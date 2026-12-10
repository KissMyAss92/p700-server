// Adapted from Niun/keyboard-server; MIT, see licenses/Keyboard-Server-MIT.txt.
#include "device.hpp"
#include "esp_app_desc.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_ota_ops.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "mbedtls/sha256.h"
#include <atomic>
#include <cstring>
#include <ctime>
#include <mutex>
namespace device {
static std::mutex otaLock;
static std::string phase = "idle", errorText, summary;
static p700::Manifest offered, prepared;
static bool available = false;
static uint64_t preparedUntil = 0;
static std::atomic<bool> working{false};
static std::atomic<unsigned> percent{0};
static time_t checked = 0;
static void fail(const std::string &error) {
  {
    std::lock_guard<std::mutex> g(otaLock);
    phase = "error";
    errorText = error;
    preparedUntil = 0;
  }
  working = false;
  endMaintenance();
}
static void success() {
  {
    std::lock_guard<std::mutex> g(otaLock);
    phase = "restarting";
    preparedUntil = 0;
  }
  rebootSoon();
}
bool parseManifest(const cJSON *j, p700::Manifest &m, std::string &error) {
  if (!j || !cJSON_IsObject(j)) {
    error = "Ungültiges Manifest";
    return false;
  }
  auto number = [&](const char *key) -> double {
    auto *v = cJSON_GetObjectItemCaseSensitive(j, key);
    return cJSON_IsNumber(v) ? v->valuedouble : -1;
  };
  if (number("manifest_version") != 1 || number("config_schema") != 1 ||
      number("size") < 4096 || number("size") > p700::MaxImage ||
      number("size") != int64_t(number("size"))) {
    error = "Ungültige Manifest-Metadaten";
    return false;
  }
  m.manifestVersion = 1;
  m.schema = 1;
  m.size = size_t(number("size"));
  m.version = str(j, "version");
  if (!m.version.empty() && m.version[0] == 'v')
    m.version.erase(0, 1);
  m.hardware = str(j, "hardware");
  m.layout = str(j, "layout");
  m.sha256 = str(j, "sha256");
  m.url = str(j, "url");
  m.summary = str(j, "summary");
  if (m.summary.size() > 512) {
    error = "Release-Text zu lang";
    return false;
  }
  return p700::eligible(m, version(), error);
}
/** HTTPS requests never redirect and never forward credentials to another
 * origin. */
struct Download {
  esp_http_client_handle_t handle = nullptr;
  explicit Download(const std::string &url) {
    auto s = settings();
    if (p700::origin(url) != p700::origin(s.repository))
      return;
    esp_http_client_config_t cfg{};
    cfg.url = url.c_str();
    cfg.crt_bundle_attach = esp_crt_bundle_attach;
    cfg.timeout_ms = 10000;
    cfg.disable_auto_redirect = true;
    cfg.buffer_size = 4096;
    handle = esp_http_client_init(&cfg);
    if (!handle)
      return;
    esp_http_client_set_header(handle, "User-Agent", "P700-Server/0.2");
    if (!s.releaseToken.empty()) {
      auto auth = "token " + s.releaseToken;
      esp_http_client_set_header(handle, "Authorization", auth.c_str());
    }
    if (esp_http_client_open(handle, 0) != ESP_OK ||
        esp_http_client_fetch_headers(handle) < 0 ||
        esp_http_client_get_status_code(handle) != 200) {
      esp_http_client_cleanup(handle);
      handle = nullptr;
    }
  }
  ~Download() {
    if (handle)
      esp_http_client_cleanup(handle);
  }
  bool text(std::string &result, size_t max) {
    if (!handle)
      return false;
    char data[2048];
    result.clear();
    while (true) {
      int n = esp_http_client_read(handle, data, sizeof(data));
      if (n < 0)
        return false;
      if (n == 0)
        return esp_http_client_is_complete_data_received(handle);
      if (result.size() + n > max)
        return false;
      result.append(data, n);
    }
  }
};
struct ImageWriter {
  esp_ota_handle_t handle = 0;
  const esp_partition_t *partition = nullptr;
  mbedtls_sha256_context hash;
  size_t received = 0;
  bool begun = false;
  ImageWriter() { mbedtls_sha256_init(&hash); }
  ~ImageWriter() {
    if (begun)
      esp_ota_abort(handle);
    mbedtls_sha256_free(&hash);
  }
  bool begin(size_t size) {
    partition = esp_ota_get_next_update_partition(nullptr);
    if (!partition || size > partition->size)
      return false;
    if (esp_ota_begin(partition, size, &handle) != ESP_OK)
      return false;
    begun = true;
    return mbedtls_sha256_starts(&hash, 0) == 0;
  }
  bool write(const void *data, size_t n, const p700::Manifest &m) {
    if (received + n > m.size || esp_ota_write(handle, data, n) != ESP_OK ||
        mbedtls_sha256_update(&hash, (const unsigned char *)data, n) != 0)
      return false;
    received += n;
    percent = unsigned(received * 100 / m.size);
    return true;
  }
  bool finish(const p700::Manifest &m) {
    if (received != m.size)
      return false;
    unsigned char digest[32];
    if (mbedtls_sha256_finish(&hash, digest) != 0)
      return false;
    char hex[65];
    for (int i = 0; i < 32; i++)
      snprintf(hex + i * 2, 3, "%02x", digest[i]);
    if (m.sha256 != hex)
      return false;
    esp_err_t result = esp_ota_end(handle);
    begun = false;
    if (result != ESP_OK)
      return false;
    esp_app_desc_t desc{};
    if (esp_ota_get_partition_description(partition, &desc) != ESP_OK ||
        strcmp(desc.project_name, "p700_server") || m.version != desc.version)
      return false;
    return esp_ota_set_boot_partition(partition) == ESP_OK;
  }
};
static void checkWork() {
  auto finish = []() {
    working = false;
    endMaintenance();
  };
  auto s = settings();
  if (!p700::validRepository(s.repository)) {
    fail("Gitea-Updatequelle fehlt. Firmware lokal hochladen oder Quelle konfigurieren.");
    return;
  }
  // A normal public-PKI HTTPS connection requires a synchronized wall clock.
  if (time(nullptr) < 1735689600) {
    fail("Uhrzeit noch nicht synchronisiert; Internet/SNTP prüfen oder lokal "
         "hochladen");
    return;
  }
  auto base = p700::origin(s.repository);
  auto path = s.repository.substr(base.size());
  std::string raw;
  {
    Download api(base + "/api/v1/repos" + path + "/releases/latest");
    if (!api.text(raw, 32768)) {
      fail("Release-Abfrage fehlgeschlagen (bei privatem Repository Lesetoken "
           "hinterlegen)");
      return;
    }
  }
  auto release = json(cJSON_Parse(raw.c_str()));
  if (!release || cJSON_IsTrue(cJSON_GetObjectItem(release.get(), "draft")) ||
      cJSON_IsTrue(cJSON_GetObjectItem(release.get(), "prerelease"))) {
    fail("Kein stabiles Release gefunden");
    return;
  }
  std::string url;
  auto *attachments = cJSON_GetObjectItem(release.get(), "assets");
  cJSON *item = nullptr;
  cJSON_ArrayForEach(item, attachments) if (str(item, "name") == "update.json")
      url = str(item, "browser_download_url");
  if (url.empty() || p700::origin(url) != base) {
    fail("Passendes update.json fehlt oder liegt auf einem fremden Host");
    return;
  }
  {
    Download manifest(url);
    if (!manifest.text(raw, 4096)) {
      fail("Manifest konnte nicht geladen werden");
      return;
    }
  }
  auto j = json(cJSON_Parse(raw.c_str()));
  p700::Manifest m;
  std::string reason;
  if (j && str(j.get(), "version") == version()) {
    {
      std::lock_guard<std::mutex> g(otaLock);
      available = false;
      phase = "idle";
      errorText.clear();
      checked = time(nullptr);
    }
    finish();
    return;
  }
  if (!parseManifest(j.get(), m, reason) || p700::origin(m.url) != base) {
    fail(reason.empty() ? "Firmware-URL liegt auf fremdem Host" : reason);
    return;
  }
  {
    std::lock_guard<std::mutex> g(otaLock);
    offered = m;
    summary = m.summary;
    available = true;
    phase = "idle";
    errorText.clear();
    checked = time(nullptr);
  }
  finish();
}
static void installWork() {
  p700::Manifest m;
  {
    std::lock_guard<std::mutex> g(otaLock);
    m = offered;
  }
  Download download(m.url);
  ImageWriter writer;
  bool ok = download.handle && writer.begin(m.size);
  char bytes[4096];
  while (ok && writer.received < m.size) {
    int n =
        esp_http_client_read(download.handle, bytes,
                             std::min(sizeof(bytes), m.size - writer.received));
    if (n <= 0) {
      ok = false;
      break;
    }
    ok = writer.write(bytes, n, m);
  }
  if (ok)
    ok = writer.finish(m);
  if (ok)
    success();
  else
    fail("OTA-Image unvollständig, inkompatibel oder Prüfsumme ungültig");
}
/** Finish C++ scopes before deleting a FreeRTOS task; vTaskDelete does not
 * unwind. */
static void checkTask(void *) {
  checkWork();
  vTaskDelete(nullptr);
}
static void installTask(void *) {
  installWork();
  vTaskDelete(nullptr);
}
bool otaCheck() {
  if (working.exchange(true))
    return false;
  if (!beginMaintenance()) {
    working = false;
    return false;
  }
  percent = 0;
  {
    std::lock_guard<std::mutex> g(otaLock);
    phase = "checking";
    errorText.clear();
  }
  if (xTaskCreate(checkTask, "km-release", 12288, nullptr, 3, nullptr) !=
      pdPASS) {
    fail("Kein Speicher für Updateprüfung");
    return false;
  }
  return true;
}
bool otaInstall() {
  {
    std::lock_guard<std::mutex> g(otaLock);
    if (!available)
      return false;
  }
  if (working.exchange(true))
    return false;
  if (!beginMaintenance()) {
    working = false;
    return false;
  }
  percent = 0;
  {
    std::lock_guard<std::mutex> g(otaLock);
    phase = "downloading";
    errorText.clear();
  }
  if (xTaskCreate(installTask, "km-ota", 12288, nullptr, 3, nullptr) !=
      pdPASS) {
    fail("Kein Speicher für OTA");
    return false;
  }
  return true;
}
bool otaPrepare(const cJSON *j, std::string &error) {
  p700::Manifest m;
  if (!parseManifest(j, m, error))
    return false;
  if (working.exchange(true)) {
    error = "Update bereits aktiv";
    return false;
  }
  if (!beginMaintenance()) {
    working = false;
    error = "Wartung bereits aktiv";
    return false;
  }
  std::lock_guard<std::mutex> g(otaLock);
  prepared = m;
  preparedUntil = nowMs() + 60000;
  phase = "prepared";
  errorText.clear();
  percent = 0;
  return true;
}
esp_err_t otaUpload(httpd_req_t *req) {
  p700::Manifest m;
  {
    std::lock_guard<std::mutex> g(otaLock);
    if (!working || phase != "prepared" || nowMs() > preparedUntil)
      return ESP_ERR_INVALID_STATE;
    m = prepared;
    phase = "uploading";
    preparedUntil = 0;
  }
  if (req->content_len != m.size) {
    fail("Uploadgröße passt nicht zum Manifest");
    return ESP_ERR_INVALID_SIZE;
  }
  ImageWriter writer;
  if (!writer.begin(m.size)) {
    fail("OTA-Partition nicht verfügbar");
    return ESP_FAIL;
  }
  char bytes[4096];
  auto last = nowMs();
  while (writer.received < m.size) {
    int n = httpd_req_recv(req, bytes,
                           std::min(sizeof(bytes), m.size - writer.received));
    if (n == HTTPD_SOCK_ERR_TIMEOUT && nowMs() - last < 10000)
      continue;
    if (n <= 0 || !writer.write(bytes, n, m)) {
      fail("Firmware-Upload abgebrochen");
      return ESP_FAIL;
    }
    last = nowMs();
  }
  if (!writer.finish(m)) {
    fail("Firmware ungültig: SHA-256, Image oder Version stimmt nicht");
    return ESP_FAIL;
  }
  success();
  return ESP_OK;
}
void otaTick() {
  bool expired = false;
  {
    std::lock_guard<std::mutex> g(otaLock);
    expired = preparedUntil && nowMs() > preparedUntil;
  }
  if (expired)
    fail("Uploadvorbereitung abgelaufen");
}
cJSON *otaStatus() {
  std::lock_guard<std::mutex> g(otaLock);
  auto *j = cJSON_CreateObject();
  cJSON_AddStringToObject(j, "installed_version", version().c_str());
  cJSON_AddStringToObject(j, "latest_version",
                          available ? offered.version.c_str()
                                    : version().c_str());
  cJSON_AddBoolToObject(j, "available", available);
  cJSON_AddBoolToObject(j, "in_progress", working);
  cJSON_AddStringToObject(j, "phase", phase.c_str());
  cJSON_AddStringToObject(j, "error", errorText.c_str());
  cJSON_AddStringToObject(j, "summary", summary.c_str());
  cJSON_AddNumberToObject(j, "progress", percent);
  cJSON_AddNumberToObject(j, "last_checked", checked);
  return j;
}
} // namespace device
