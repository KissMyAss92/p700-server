#include "device.hpp"
#include "esp_https_server.h"
#include "esp_log.h"
#include "esp_random.h"
extern "C" {
#include "mbedtls/constant_time.h"
}
#include "mbedtls/ecp.h"
#include "mbedtls/pk.h"
#include "mbedtls/x509_crt.h"
#include "mcp.hpp"
#include "nvs.h"
#include <cstring>
#include <mutex>

namespace device {
namespace {
struct Access {
  std::string host, cert, key, digest;
};
Access access;
std::mutex adminLock, tokenLock;
std::string activeDigest;
httpd_handle_t listener = nullptr;
nvs_handle_t store;

int randomBytes(void *, unsigned char *p, size_t len) {
  esp_fill_random(p, len);
  return 0;
}

bool makeIdentity(Access &a, const std::string &host) {
  mbedtls_pk_context key;
  mbedtls_x509write_cert crt;
  mbedtls_pk_init(&key);
  mbedtls_x509write_crt_init(&crt);
  const auto cn = "CN=" + host.substr(0, host.find('.'));
  mbedtls_x509_san_list san{};
  san.node.type = MBEDTLS_X509_SAN_DNS_NAME;
  san.node.san.unstructured_name.p = (unsigned char *)host.data();
  san.node.san.unstructured_name.len = host.size();
  unsigned char serial[16];
  esp_fill_random(serial, sizeof(serial));
  serial[0] = (serial[0] & 0x3f) | 0x40;
  std::vector<unsigned char> pem(2048);
  mbedtls_x509write_crt_set_version(&crt, MBEDTLS_X509_CRT_VERSION_3);
  mbedtls_x509write_crt_set_md_alg(&crt, MBEDTLS_MD_SHA256);
  mbedtls_x509write_crt_set_subject_key(&crt, &key);
  mbedtls_x509write_crt_set_issuer_key(&crt, &key);
  bool ok =
      mbedtls_pk_setup(&key, mbedtls_pk_info_from_type(MBEDTLS_PK_ECKEY)) ==
          0 &&
      mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, mbedtls_pk_ec(key),
                          randomBytes, nullptr) == 0 &&
      mbedtls_x509write_crt_set_serial_raw(&crt, serial, sizeof(serial)) == 0 &&
      mbedtls_x509write_crt_set_subject_name(&crt, cn.c_str()) == 0 &&
      mbedtls_x509write_crt_set_issuer_name(&crt, cn.c_str()) == 0 &&
      mbedtls_x509write_crt_set_subject_alternative_name(&crt, &san) == 0 &&
      mbedtls_x509write_crt_set_basic_constraints(&crt, 0, -1) == 0 &&
      mbedtls_x509write_crt_set_key_usage(
          &crt, MBEDTLS_X509_KU_DIGITAL_SIGNATURE) == 0 &&
      mbedtls_x509write_crt_set_validity(&crt, "20240101000000",
                                         "20491231235959") == 0 &&
      mbedtls_x509write_crt_pem(&crt, pem.data(), pem.size(), randomBytes,
                                nullptr) == 0;
  if (ok) {
    a.cert.assign((char *)pem.data());
    ok = mbedtls_pk_write_key_pem(&key, pem.data(), pem.size()) == 0;
    if (ok) {
      a.key.assign((char *)pem.data());
      a.host = host;
    }
  }
  mbedtls_x509write_crt_free(&crt);
  mbedtls_pk_free(&key);
  return ok;
}

bool persist(const Access &a) {
  auto obj = json(cJSON_CreateObject());
  for (auto pair : {std::pair{"host", &a.host},
                    {"cert", &a.cert},
                    {"key", &a.key},
                    {"digest", &a.digest}})
    cJSON_AddStringToObject(obj.get(), pair.first, pair.second->c_str());
  char *raw = cJSON_PrintUnformatted(obj.get());
  if (!raw)
    return false;
  auto err = nvs_set_str(store, "access", raw);
  cJSON_free(raw);
  return err == ESP_OK && nvs_commit(store) == ESP_OK;
}

esp_err_t respond(httpd_req_t *r, const char *status,
                  const char *body = nullptr) {
  httpd_resp_set_status(r, status);
  httpd_resp_set_hdr(r, "Cache-Control", "no-store");
  if (body)
    httpd_resp_set_type(r, "application/json");
  return httpd_resp_send(r, body, body ? HTTPD_RESP_USE_STRLEN : 0);
}

std::string header(httpd_req_t *r, const char *name) {
  auto len = httpd_req_get_hdr_value_len(r, name);
  if (!len || len > 512)
    return {};
  std::vector<char> val(len + 1);
  return httpd_req_get_hdr_value_str(r, name, val.data(), val.size()) == ESP_OK
             ? val.data()
             : "";
}

esp_err_t handleRequest(httpd_req_t *r) {
  // This endpoint is for native MCP clients. No browser origins are trusted.
  if (httpd_req_get_hdr_value_len(r, "Origin"))
    return respond(r, "403 Forbidden");
  auto auth = header(r, "Authorization");
  bool allowed = false;
  if (auth.size() == 71 && auth.compare(0, 7, "Bearer ") == 0) {
    auto digest = sha256(auth.data() + 7, 64);
    std::lock_guard<std::mutex> lock(tokenLock);
    allowed = activeDigest.size() == digest.size() &&
              mbedtls_ct_memcmp(activeDigest.data(), digest.data(),
                                digest.size()) == 0;
  }
  if (!allowed) {
    httpd_resp_set_hdr(r, "WWW-Authenticate", "Bearer");
    return respond(r, "401 Unauthorized");
  }
  if (r->method != HTTP_POST) {
    httpd_resp_set_hdr(r, "Allow", "POST");
    return respond(r, "405 Method Not Allowed");
  }
  auto contentType = header(r, "Content-Type");
  if (contentType.substr(0, contentType.find(';')) != "application/json")
    return respond(r, "415 Unsupported Media Type");
  const auto protocol = header(r, "MCP-Protocol-Version");
  if (!protocol.empty() && !mcpVersion(protocol.c_str()))
    return respond(r, "400 Bad Request");
  if (r->content_len > 4096)
    return respond(r, "413 Payload Too Large");
  std::string body(r->content_len, '\0');
  size_t offset = 0;
  while (offset < body.size()) {
    int got = httpd_req_recv(r, body.data() + offset, body.size() - offset);
    if (got <= 0)
      return ESP_FAIL;
    offset += got;
  }
  auto req = json(boundedMcpJson(body.data(), body.size())
                      ? cJSON_ParseWithLengthOpts(body.c_str(), body.size() + 1,
                                                  nullptr, true)
                      : nullptr);
  int status;
  auto reply = json(mcpRequest(req.get(), status));
  if (status == 202)
    return respond(r, "202 Accepted");
  char *raw = cJSON_PrintUnformatted(reply.get());
  if (!raw)
    return respond(r, "503 Service Unavailable");
  auto result = respond(r, status == 400 ? "400 Bad Request" : "200 OK", raw);
  cJSON_free(raw);
  return result;
}

esp_err_t handle(httpd_req_t *r) {
  try {
    return handleRequest(r);
  } catch (const std::bad_alloc &) {
    return respond(r, "503 Service Unavailable");
  }
}

void stopListener() {
  if (listener) {
    httpd_ssl_stop(listener);
    listener = nullptr;
  }
}
bool listen(const Access &a) {
  httpd_ssl_config_t cfg = HTTPD_SSL_CONFIG_DEFAULT();
  cfg.httpd.stack_size = 16384;
  cfg.httpd.max_open_sockets = 2;
  cfg.httpd.lru_purge_enable = true;
  cfg.port_secure = 443;
  cfg.servercert = (const uint8_t *)a.cert.c_str();
  cfg.servercert_len = a.cert.size() + 1;
  cfg.prvtkey_pem = (const uint8_t *)a.key.c_str();
  cfg.prvtkey_len = a.key.size() + 1;
  httpd_handle_t server = nullptr;
  if (httpd_ssl_start(&server, &cfg) != ESP_OK)
    return false;
  for (auto method : {HTTP_POST, HTTP_GET, HTTP_DELETE}) {
    httpd_uri_t uri{};
    uri.uri = "/mcp";
    uri.method = method;
    uri.handler = handle;
    if (httpd_register_uri_handler(server, &uri) != ESP_OK) {
      httpd_ssl_stop(server);
      return false;
    }
  }
  listener = server;
  return true;
}
void setDigest(const std::string &digest) {
  std::lock_guard<std::mutex> lock(tokenLock);
  activeDigest = digest;
}
} // namespace

void startMcp() {
  std::lock_guard<std::mutex> lock(adminLock);
  if (nvs_open("p700-mcp", NVS_READWRITE, &store) != ESP_OK)
    return;
  size_t n = 0;
  if (nvs_get_str(store, "access", nullptr, &n) != ESP_OK || !n || n > 4096)
    return;
  std::vector<char> raw(n);
  if (nvs_get_str(store, "access", raw.data(), &n) != ESP_OK)
    return;
  auto obj = json(cJSON_Parse(raw.data()));
  access = {str(obj.get(), "host"), str(obj.get(), "cert"),
            str(obj.get(), "key"), str(obj.get(), "digest")};
  if (p700::validDigest(access.digest)) {
    if (listen(access))
      setDigest(access.digest);
    else
      ESP_LOGW("mcp", "HTTPS listener could not start");
  }
}

cJSON *mcpSettings(const std::string &action, const std::string &digest) {
  std::lock_guard<std::mutex> lock(adminLock);
  if (action == "enable" || action == "rotate" || action == "disable") {
    if (!store)
      return error("MCP-Speicher nicht verfügbar.");
    Access next = access;
    bool newIdentity = false;
    if (action == "disable")
      next.digest.clear();
    else {
      if (!p700::validDigest(digest))
        return error("Ungültiger Token-Prüfwert.");
      const auto host = settings().hostname + ".local";
      newIdentity = next.host != host || next.cert.empty() || next.key.empty();
      if (newIdentity && !makeIdentity(next, host))
        return error("Gerätezertifikat konnte nicht erzeugt werden.");
      next.digest = digest;
    }
    if (!persist(next))
      return error("MCP-Zugang konnte nicht gespeichert werden.");
    setDigest({});
    if (newIdentity || next.digest.empty())
      stopListener();
    access = std::move(next);
    if (!access.digest.empty() && !listener && !listen(access))
      return error("HTTPS konnte nicht starten. Zugang erneut erstellen.");
    setDigest(access.digest);
  } else if (!action.empty())
    return error("Unbekannte MCP-Einstellung.");
  auto *j = cJSON_CreateObject();
  cJSON_AddBoolToObject(j, "ok", true);
  cJSON_AddBoolToObject(j, "enabled", !access.digest.empty());
  cJSON_AddBoolToObject(j, "running", listener != nullptr);
  if (!access.cert.empty()) {
    auto url = "https://" + access.host + "/mcp";
    cJSON_AddStringToObject(j, "url", url.c_str());
    cJSON_AddStringToObject(j, "certificate", access.cert.c_str());
  }
  return j;
}
} // namespace device
