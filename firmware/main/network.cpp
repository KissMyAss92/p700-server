// Adapted from Niun/keyboard-server; MIT, see licenses/Keyboard-Server-MIT.txt.
#include "device.hpp"
#include "esp_event.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_sntp.h"
#include "esp_wifi.h"
#include "mdns.h"
#include <algorithm>
#include <atomic>
#include <cstring>
#include <mutex>
namespace device {
static std::atomic<bool> connected{false}, ap{false};
static std::atomic<unsigned> reconnects{0};
static esp_netif_t *sta;
static bool configured = false;
static uint64_t lastTry = 0;
static std::atomic<uint64_t> disconnectedAt{0};
static std::string apName, apPassword;
static std::mutex scanLock, changeLock;
// Only the main loop applies driver changes. HTTP queues a draft and returns
// first.
static std::string changePhase = "idle", changeIp, changeError;
static Settings previousNetwork, nextNetwork;
static uint64_t changeAt = 0, changeDeadline = 0, keepApUntil = 0;
static bool changingLocked() {
  return changePhase == "scheduled" || changePhase == "connecting";
}
bool networkChanging() {
  std::lock_guard<std::mutex> guard(changeLock);
  return changingLocked();
}
/** Read the actual DHCP lease, never predict an address before association. */
static std::string stationAddress() {
  esp_netif_ip_info_t ip{};
  esp_netif_get_ip_info(sta, &ip);
  char address[20];
  snprintf(address, sizeof(address), IPSTR, IP2STR(&ip.ip));
  return address;
}
cJSON *scheduleNetworkChange(const Settings &previous, const Settings &next) {
  std::lock_guard<std::mutex> guard(changeLock);
  previousNetwork = previous;
  nextNetwork = next;
  changePhase = "scheduled";
  changeIp.clear();
  changeError.clear();
  changeAt = nowMs() + 3000;
  auto *j = cJSON_CreateObject();
  cJSON_AddBoolToObject(j, "ok", true);
  cJSON_AddBoolToObject(j, "network_change", true);
  cJSON_AddStringToObject(j, "hostname", next.hostname.c_str());
  cJSON_AddStringToObject(j, "setup_ssid", apName.c_str());
  // Only this authenticated POST exposes the temporary AP password, never
  // status/logs.
  cJSON_AddStringToObject(j, "setup_password", apPassword.c_str());
  return j;
}
/** Reconfigure STA while the setup interface stays reachable; no MCU reboot. */
static esp_err_t applyNetwork(const Settings &s) {

  esp_wifi_disconnect();
  connected = false;
  disconnectedAt = nowMs();
  configured = !s.ssid.empty();
  wifi_config_t cfg{};
  memcpy(cfg.sta.ssid, s.ssid.data(), s.ssid.size());
  memcpy(cfg.sta.password, s.wifiPassword.data(), s.wifiPassword.size());
  // Select the strongest matching AP across all channels, without pinning a BSSID.
  cfg.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
  cfg.sta.sort_method = WIFI_CONNECT_AP_BY_SIGNAL;
  cfg.sta.failure_retry_cnt = 2;
  cfg.sta.rm_enabled = true;
  cfg.sta.btm_enabled = true;
  cfg.sta.pmf_cfg.capable = true;
  cfg.sta.threshold.authmode = WIFI_AUTH_OPEN;
  auto result = esp_netif_set_hostname(sta, s.hostname.c_str());
  if (result == ESP_OK)
    result = mdns_hostname_set(s.hostname.c_str());
  if (result == ESP_OK)
    result = esp_wifi_set_config(WIFI_IF_STA, &cfg);
  if (result == ESP_OK && configured)
    result = esp_wifi_connect();
  lastTry = nowMs();
  return result;
}
static bool scanning = false, scanned = false, scanRead = false;
static std::vector<wifi_ap_record_t> scanRecords;
static void apStart() {
  if (ap.load())
    return;
  wifi_config_t cfg{};
  snprintf((char *)cfg.ap.ssid, sizeof(cfg.ap.ssid), "%s", apName.c_str());
  snprintf((char *)cfg.ap.password, sizeof(cfg.ap.password), "%s",
           apPassword.c_str());
  cfg.ap.ssid_len = apName.size();
  cfg.ap.channel = 1;
  cfg.ap.max_connection = 2;
  cfg.ap.authmode = WIFI_AUTH_WPA2_PSK;
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_APSTA));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &cfg));
  ap = true;
  printf(
      "Setup-WLAN: %s\nWLAN-Passwort: %s\nEinrichtung: http://192.168.4.1/\n",
      apName.c_str(), apPassword.c_str());
}
static void events(void *, esp_event_base_t base, int32_t id, void *) {
  if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    connected = true;
    disconnectedAt = 0;
  }
  if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    connected = false;
    reconnects++;
    if (disconnectedAt == 0)
      disconnectedAt = nowMs();
  }
  if (base == WIFI_EVENT && id == WIFI_EVENT_SCAN_DONE) {
    std::lock_guard<std::mutex> g(scanLock);
    scanning = false;
    scanned = true;
  }
}
void startNetwork() {
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  sta = esp_netif_create_default_wifi_sta();
  esp_netif_create_default_wifi_ap();
  wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_wifi_init(&init));
  ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
  ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID,
                                             events, nullptr));
  ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP,
                                             events, nullptr));
  auto s = settings();
  configured = !s.ssid.empty();
  apName = "P700-Setup-" +
           s.hostname.substr(s.hostname.size() > 6 ? s.hostname.size() - 6 : 0);
  ESP_ERROR_CHECK(esp_netif_set_hostname(sta, s.hostname.c_str()));
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
  wifi_config_t cfg{};
  memcpy(cfg.sta.ssid, s.ssid.data(), s.ssid.size());
  memcpy(cfg.sta.password, s.wifiPassword.data(), s.wifiPassword.size());
  // Select the strongest matching AP across all channels, without pinning a BSSID.
  cfg.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
  cfg.sta.sort_method = WIFI_CONNECT_AP_BY_SIGNAL;
  cfg.sta.failure_retry_cnt = 2;
  cfg.sta.rm_enabled = true;
  cfg.sta.btm_enabled = true;
  cfg.sta.pmf_cfg.capable = true;
  cfg.sta.threshold.authmode = WIFI_AUTH_OPEN;
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &cfg));
  ESP_ERROR_CHECK(esp_wifi_start());
  // Radio entropy is active now; do not generate setup credentials in the gap
  // after the early boot entropy source has been disabled.
  apPassword = "123456789";
  ESP_ERROR_CHECK(esp_wifi_set_ps(WIFI_PS_MIN_MODEM));
  if (s.ssid.empty())
    apStart();
  else {
    esp_wifi_connect();
    disconnectedAt = nowMs();
  }
  ESP_ERROR_CHECK(mdns_init());
  ESP_ERROR_CHECK(mdns_hostname_set(s.hostname.c_str()));
  ESP_ERROR_CHECK(mdns_instance_name_set("P700 Server"));
  mdns_service_add(nullptr, "_http", "_tcp", 80, nullptr, 0);
  esp_sntp_setoperatingmode(SNTP_OPMODE_POLL);
  esp_sntp_setservername(0, "pool.ntp.org");
  esp_sntp_init();
}
void networkTick() {
  std::lock_guard<std::mutex> guard(changeLock);
  auto now = nowMs();
  if (changePhase == "scheduled" && now >= changeAt) {
    apStart();
    keepApUntil = now + 300000;
    changePhase = "connecting";
    changeDeadline = now + 30000;
    if (applyNetwork(nextNetwork) != ESP_OK)
      changeDeadline = now;
    else if (!configured) {
      changePhase = "connected";
      previousNetwork = Settings{};
      nextNetwork = Settings{};
    }
  }
  if (changePhase == "connecting") {
    if (connected) {
      changePhase = "connected";
      changeIp = stationAddress();
      keepApUntil = now + 300000;
      // Credentials are already persisted; drop private backup copies after
      // success.
      previousNetwork = Settings{};
      nextNetwork = Settings{};
    } else if (now >= changeDeadline) {
      auto saved = restoreNetworkSettings(previousNetwork);
      auto restored = applyNetwork(previousNetwork);
      changePhase = "failed";
      changeError = saved == ESP_OK && restored == ESP_OK
                        ? "Neues WLAN nicht erreichbar. Bisheriges WLAN "
                          "wiederhergestellt."
                        : "WLAN-Wechsel fehlgeschlagen. Bitte über das "
                          "Setup-WLAN prüfen.";
      keepApUntil = now + 300000;
      previousNetwork = Settings{};
      nextNetwork = Settings{};
    }
  }
  if (connected) {
    if (ap && now >= keepApUntil && !changingLocked()) {
      esp_wifi_set_mode(WIFI_MODE_STA);
      ap = false;
    }
    return;
  }
  if (now > disconnectedAt + 20000)
    apStart();
  if (configured && now - lastTry >= 60000) {
    esp_wifi_connect();
    lastTry = now;
  }
}
cJSON *networkStatus() {
  std::lock_guard<std::mutex> guard(changeLock);
  auto *j = cJSON_CreateObject();
  cJSON_AddStringToObject(j, "network_change_phase", changePhase.c_str());
  cJSON_AddStringToObject(j, "network_change_ip", changeIp.c_str());
  cJSON_AddStringToObject(j, "network_change_error", changeError.c_str());
  cJSON_AddBoolToObject(j, "wifi_connected", connected);
  cJSON_AddBoolToObject(j, "ap", ap);
  cJSON_AddStringToObject(j, "ap_name", apName.c_str());
  cJSON_AddNumberToObject(j, "wifi_reconnects", reconnects);
  wifi_ap_record_t info{};
  if (connected && esp_wifi_sta_get_ap_info(&info) == ESP_OK) {
    cJSON_AddStringToObject(j, "wifi_ssid", (char *)info.ssid);
    cJSON_AddNumberToObject(j, "wifi_rssi", info.rssi);
  }
  cJSON_AddStringToObject(j, "ip", connected ? stationAddress().c_str() : "");
  return j;
}
cJSON *scanNetworks(bool start) {
  std::lock_guard<std::mutex> g(scanLock);
  auto *j = cJSON_CreateObject();
  if (start && !scanning) {
    wifi_scan_config_t cfg{};
    cfg.show_hidden = false;
    auto err = esp_wifi_scan_start(&cfg, false);
    if (err == ESP_OK) {
      scanning = true;
      scanned = false;
      scanRead = false;
      scanRecords.clear();
    } else
      cJSON_AddStringToObject(j, "error", "WLAN-Suche momentan nicht möglich");
  }
  cJSON_AddStringToObject(j, "state",
                          scanning  ? "scanning"
                          : scanned ? "complete"
                                    : "idle");
  auto *list = cJSON_AddArrayToObject(j, "networks");
  if (!scanning && scanned) {
    if (!scanRead) {
      uint16_t count = 24;
      scanRecords.resize(count);
      if (esp_wifi_scan_get_ap_records(&count, scanRecords.data()) != ESP_OK)
        count = 0;
      scanRecords.resize(count);
      scanRead = true;
    }
    const auto &records = scanRecords;
    const size_t n = records.size();
    {
      std::vector<std::string> seen;
      for (unsigned i = 0; i < n; i++) {
        std::string name = (char *)records[i].ssid;
        if (name.empty() ||
            std::find(seen.begin(), seen.end(), name) != seen.end())
          continue;
        seen.push_back(name);
        auto *item = cJSON_CreateObject();
        cJSON_AddStringToObject(item, "ssid", name.c_str());
        cJSON_AddNumberToObject(item, "rssi", records[i].rssi);
        cJSON_AddBoolToObject(item, "secured",
                              records[i].authmode != WIFI_AUTH_OPEN);
        cJSON_AddItemToArray(list, item);
      }
    }
  }
  return j;
}
} // namespace device
