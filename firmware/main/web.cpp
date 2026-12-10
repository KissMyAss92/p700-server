#include "device.hpp"
#include "esp_system.h"
#include "web_assets.hpp"
#include "web_auth.hpp"
#include <atomic>
#include <cstring>
namespace device {
static std::atomic<uint64_t> restartAt{0};
void rebootSoon() { restartAt = nowMs() + 1500; }
void webTick() {
  if (restartAt && nowMs() >= restartAt)
    esp_restart();
}
static std::string header(httpd_req_t *r, const char *key) {
  size_t n = httpd_req_get_hdr_value_len(r, key);
  if (n > 512)
    return {};
  std::vector<char> b(n + 1);
  if (httpd_req_get_hdr_value_str(r, key, b.data(), b.size()) != ESP_OK)
    return {};
  return b.data();
}
static esp_err_t sendJson(httpd_req_t *r, cJSON *j) {
  auto holder = json(j);
  char *raw = cJSON_PrintUnformatted(j);
  if (!raw)
    return ESP_ERR_NO_MEM;
  httpd_resp_set_type(r, "application/json");
  httpd_resp_set_hdr(r, "Cache-Control", "no-store");
  if (num(j, "status") == 401)
    httpd_resp_set_status(r, "401 Unauthorized");
  else if (cJSON_IsFalse(cJSON_GetObjectItem(j, "ok")))
    httpd_resp_set_status(r, "400 Bad Request");
  auto e = httpd_resp_sendstr(r, raw);
  cJSON_free(raw);
  return e;
}
static esp_err_t handler(httpd_req_t *r) {
  std::string path = r->uri;
  auto q = path.find('?');
  if (q != std::string::npos)
    path.resize(q);
  if (path.rfind("/api/", 0) == 0) {
    const auto supplied = header(r, "X-P700-Session");
    const auto token = supplied == "browser-session" || supplied.empty()
        ? p700::browserSession(header(r, "Cookie")) : supplied;
    if (path != "/api/login" && (!authorized(token) ||
        (r->method == HTTP_POST && supplied.empty()))) {
      auto *j = error("Bitte am Gerät anmelden");
      cJSON_AddNumberToObject(j, "status", 401);
      return sendJson(r, j);
    }
    // A custom session header (no CORS) prevents cross-origin form submissions.
    if (path == "/api/update/upload") {
      if (r->method != HTTP_POST || !authorized(token))
        return sendJson(r, error("Anmeldung erforderlich"));
      if (otaUpload(r) != ESP_OK)
        return sendJson(r, error("Update fehlgeschlagen. Status prüfen."));
      auto *j = cJSON_CreateObject();
      cJSON_AddBoolToObject(j, "ok", true);
      return sendJson(r, j);
    }
    if (path == "/api/jobs/data") {
      if (r->method != HTTP_POST || !authorized(token))
        return sendJson(r, error("Anmeldung erforderlich"));
      if (r->content_len < 1 || r->content_len > 4096)
        return sendJson(r, error("Datenblock zu groß"));
      const auto id = header(r, "X-P700-Job"), off = header(r, "X-P700-Offset");
      if (off.empty() ||
          off.find_first_not_of("0123456789") != std::string::npos ||
          off.size() > 7)
        return sendJson(r, error("Offset ungültig"));
      std::vector<uint8_t> b(r->content_len);
      size_t n = 0;
      while (n < b.size()) {
        int got = httpd_req_recv(r, (char *)b.data() + n, b.size() - n);
        if (got <= 0)
          return ESP_FAIL;
        n += got;
      }
      std::string e;
      if (!appendRaster(id, strtoul(off.c_str(), nullptr, 10), b.data(),
                        b.size(), e))
        return sendJson(r, error(e));
      auto *j = cJSON_CreateObject();
      cJSON_AddBoolToObject(j, "ok", true);
      return sendJson(r, j);
    }
    if (path == "/api/mcp" && r->method == HTTP_GET && r->content_len)
      return sendJson(r, error("POST erforderlich"));
    if (r->content_len > 8192)
      return sendJson(r, error("Anfrage zu groß"));
    std::string body(r->content_len, '\0');
    size_t n = 0;
    while (n < body.size()) {
      int got = httpd_req_recv(r, body.data() + n, body.size() - n);
      if (got <= 0)
        return ESP_FAIL;
      n += got;
    }
    auto b =
        json(body.empty() ? nullptr
                          : cJSON_ParseWithLength(body.data(), body.size()));
    if (!body.empty() && (!b || !cJSON_IsObject(b.get())))
      return sendJson(r, error("Ungültige JSON-Anfrage"));
    if (r->method == HTTP_GET && path != "/api/status" &&
        path != "/api/config" && path != "/api/mcp" && path != "/api/update" &&
        path != "/api/wifi/scan")
      return sendJson(r, error("POST erforderlich"));
    if (r->method == HTTP_POST &&
        header(r, "Content-Type").find("application/json") != 0)
      return sendJson(r, error("JSON erforderlich"));
    const auto dispatchStarted = nowMs();
    auto *result = dispatch(path, b.get(), token);
    if (path == "/api/login") {
      // Distinguish password work from WLAN/TCP delays without exposing secrets.
      const auto timing = "auth;dur=" + std::to_string(nowMs() - dispatchStarted);
      httpd_resp_set_hdr(r, "Server-Timing", timing.c_str());
      if (!cJSON_IsTrue(cJSON_GetObjectItem(result, "ok")))
        return sendJson(r, result);
      const auto cookie = "p700_session=" + str(result, "token") + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800";
      httpd_resp_set_hdr(r, "Set-Cookie", cookie.c_str());
      // esp_http_server retains the header pointer until the response is sent.
      return sendJson(r, result);
    }
    if (path != "/api/login" && !authorized(token))
      httpd_resp_set_hdr(r, "Set-Cookie", "p700_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    return sendJson(r, result);
  }
  if (r->method != HTTP_GET)
    return httpd_resp_send_err(r, HTTPD_405_METHOD_NOT_ALLOWED, "GET required");
  if (path == "/")
    path = "/index.html";
  const bool browserAuthed = authorized(p700::browserSession(header(r, "Cookie")));
  if (!browserAuthed && path == "/index.html") path = "/login.html";
  if (!browserAuthed && !p700::loginAsset(path))
    return httpd_resp_send_err(r, HTTPD_401_UNAUTHORIZED, "Please log in");
  for (size_t i = 0; i < assets::count; i++) {
    const auto &a = assets::files[i];
    if (path == a.path) {
      httpd_resp_set_type(r, a.mime);
      httpd_resp_set_hdr(r, "Cache-Control", a.mime == std::string("text/html") ? "no-store" : "private, no-cache");
      // Static bytes do not vary by session. Always authorize above, then
      // revalidate the cached copy even when login changed the Cookie header.
      httpd_resp_set_hdr(r, "ETag", a.etag);
      httpd_resp_set_hdr(r, "X-Content-Type-Options", "nosniff");
      if (header(r, "If-None-Match") == a.etag) {
        httpd_resp_set_status(r, "304 Not Modified");
        return httpd_resp_send(r, nullptr, 0);
      }
      if (a.compressed)
        httpd_resp_set_hdr(r, "Content-Encoding", "gzip");
      return httpd_resp_send(r, (const char *)a.data, a.size);
    }
  }
  return httpd_resp_send_err(r, HTTPD_404_NOT_FOUND, "Not found");
}
void startWeb() {
  httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
  cfg.stack_size = 12288;
  cfg.uri_match_fn = httpd_uri_match_wildcard;
  cfg.max_open_sockets = 7;
  cfg.lru_purge_enable = true;
  httpd_handle_t server;
  ESP_ERROR_CHECK(httpd_start(&server, &cfg));
  for (auto method : {HTTP_GET, HTTP_POST}) {
    httpd_uri_t route{};
    route.uri = "/*";
    route.method = method;
    route.handler = handler;
    ESP_ERROR_CHECK(httpd_register_uri_handler(server, &route));
  }
}
} // namespace device
