#include "device.hpp"
#include "password.hpp"
#include "esp_log.h"
#include "esp_app_desc.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "mbedtls/pkcs5.h"
#include "mbedtls/sha256.h"
#include "nvs.h"
#include "nvs_flash.h"
#include <mutex>
namespace device {
static std::mutex storageLock;
static Settings config;
static nvs_handle_t handle;
uint64_t nowMs() { return esp_timer_get_time() / 1000; }
std::string version() { return esp_app_get_description()->version; }
static std::string hex(const uint8_t *p, size_t n) {
  std::string s;
  const char *d = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) {
    s += d[p[i] >> 4];
    s += d[p[i] & 15];
  }
  return s;
}
std::string randomHex(size_t n) {
  std::vector<uint8_t> b(n);
  esp_fill_random(b.data(), n);
  return hex(b.data(), n);
}
std::string sha256(const void *p, size_t n) {
  uint8_t b[32];
  ESP_ERROR_CHECK(mbedtls_sha256((const uint8_t *)p, n, b, 0));
  return hex(b, 32);
}
static std::string derive(const std::string &p, const std::string &s, unsigned rounds) {
  uint8_t b[32];
  ESP_ERROR_CHECK(mbedtls_pkcs5_pbkdf2_hmac_ext(
      MBEDTLS_MD_SHA256, (const uint8_t *)p.data(), p.size(),
      (const uint8_t *)s.data(), s.size(), rounds, 32, b));
  return hex(b, 32);
}
Settings settings() {
  std::lock_guard<std::mutex> g(storageLock);
  return config;
}
void setPassword(Settings &s, const std::string &p) {
  s.passwordSalt = randomHex(16);
  s.passwordHash = derive(p, s.passwordSalt, p700::PasswordLegacyRounds);
  s.passwordFastHash = derive(p, s.passwordSalt, p700::PasswordFastRounds);
}
static esp_err_t saveLocked(const Settings &requested) {
  auto s = requested;
  // A Wi-Fi/config snapshot taken before migration must not discard the newly
  // saved verifier. A changed password/salt always replaces both verifiers.
  if (s.passwordFastHash.empty() && s.passwordHash == config.passwordHash &&
      s.passwordSalt == config.passwordSalt)
    s.passwordFastHash = config.passwordFastHash;
  auto j = json(cJSON_CreateObject());
  for (auto pair : {std::pair{"hostname", &s.hostname},
                    {"ssid", &s.ssid},
                    {"wifi_password", &s.wifiPassword},
                    {"password_salt", &s.passwordSalt},
                    {"password_hash", &s.passwordHash},
                    {"password_fast_hash_v1", &s.passwordFastHash},
                    {"release_token", &s.releaseToken},
                    {"repository", &s.repository}})
    cJSON_AddStringToObject(j.get(), pair.first, pair.second->c_str());
  char *raw = cJSON_PrintUnformatted(j.get());
  if (!raw)
    return ESP_ERR_NO_MEM;
  auto e = nvs_set_str(handle, "config", raw);
  cJSON_free(raw);
  if (e == ESP_OK)
    e = nvs_commit(handle);
  if (e == ESP_OK)
    config = s;
  return e;
}
bool verifyPassword(const std::string &p) {
  const auto s = settings();
  const auto result = p700::verifyStoredPassword(p, s.passwordSalt,
      s.passwordHash, s.passwordFastHash, derive);
  if (!result.accepted) return false;
  std::lock_guard<std::mutex> g(storageLock);
  // A password change that completed during legacy derivation invalidates it.
  if (config.passwordHash != s.passwordHash || config.passwordSalt != s.passwordSalt)
    return false;
  if (!result.migratedFastHash.empty() && config.passwordFastHash.empty()) {
    auto next = config;
    next.passwordFastHash = result.migratedFastHash;
    const auto e = saveLocked(next);
    if (e != ESP_OK)
      ESP_LOGW("password", "Could not persist fast verifier: %s", esp_err_to_name(e));
  }
  return true;
}
esp_err_t saveSettings(const Settings &s) {
  std::lock_guard<std::mutex> g(storageLock);
  return saveLocked(s);
}
esp_err_t restoreNetworkSettings(const Settings &s) {
  std::lock_guard<std::mutex> g(storageLock);
  auto next = config;
  next.ssid = s.ssid;
  next.wifiPassword = s.wifiPassword;
  next.hostname = s.hostname;
  return saveLocked(next);
}
void initStorage() {
  ESP_ERROR_CHECK(nvs_flash_init());
  ESP_ERROR_CHECK(nvs_open("p700-server", NVS_READWRITE, &handle));
  size_t n = 0;
  auto result = nvs_get_str(handle, "config", nullptr, &n);
  if (result == ESP_ERR_NVS_NOT_FOUND) {
    uint8_t mac[6];
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_WIFI_STA));
    config.hostname = "p700-" + hex(mac + 3, 3);
    setPassword(config, "123456789");
    ESP_ERROR_CHECK(saveSettings(config));
  } else {
    ESP_ERROR_CHECK(result);
    std::vector<char> b(n);
    ESP_ERROR_CHECK(nvs_get_str(handle, "config", b.data(), &n));
    auto j = json(cJSON_Parse(b.data()));
    ESP_ERROR_CHECK(j ? ESP_OK : ESP_ERR_INVALID_STATE);
    config.hostname = str(j.get(), "hostname");
    config.ssid = str(j.get(), "ssid");
    config.wifiPassword = str(j.get(), "wifi_password");
    config.passwordSalt = str(j.get(), "password_salt");
    config.passwordHash = str(j.get(), "password_hash");
    config.passwordFastHash = str(j.get(), "password_fast_hash_v1");
    config.releaseToken = str(j.get(), "release_token");
    config.repository = str(j.get(), "repository");
    ESP_ERROR_CHECK(p700::validHostname(config.hostname) &&
                            p700::validDigest(config.passwordHash) &&
                            (config.passwordFastHash.empty() || p700::validDigest(config.passwordFastHash)) &&
                            config.ssid.size() <= 32 &&
                            config.wifiPassword.size() <= 63
                        ? ESP_OK
                        : ESP_ERR_INVALID_STATE);
  }
}
} // namespace device
