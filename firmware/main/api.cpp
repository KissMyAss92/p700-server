#include "device.hpp"
#include <deque>
#include <mutex>
namespace device {
static std::mutex authLock;
static std::deque<std::pair<std::string, uint64_t>> sessions;
static uint64_t nextLogin = 0;
bool authorized(const std::string &t) {
  std::lock_guard<std::mutex> g(authLock);
  if (t.size() != 48)
    return false;
  for (auto &s : sessions)
    if (s.first == t && nowMs() < s.second)
      return true;
  return false;
}
cJSON *dispatch(const std::string &path, const cJSON *b,
                const std::string &token) {
  if (path == "/api/login") {
    {
      std::lock_guard<std::mutex> g(authLock);
      if (nowMs() < nextLogin)
        return error("Bitte kurz warten und erneut anmelden");
      nextLogin = nowMs() + 1000;
    }
    if (!verifyPassword(str(b, "password")))
      return error("Gerätepasswort falsch");
    auto key = randomHex(24);
    {
      std::lock_guard<std::mutex> g(authLock);
      if (sessions.size() >= 8)
        sessions.pop_front();
      sessions.emplace_back(key, nowMs() + 8 * 60 * 60 * 1000);
    }
    auto *j = cJSON_CreateObject();
    cJSON_AddBoolToObject(j, "ok", true);
    cJSON_AddStringToObject(j, "token", key.c_str());
    return j;
  }
  if (path == "/api/logout") {
    std::lock_guard<std::mutex> g(authLock);
    for (auto i = sessions.begin(); i != sessions.end();)
      if (i->first == token)
        i = sessions.erase(i);
      else
        ++i;
    auto *j = cJSON_CreateObject();
    cJSON_AddBoolToObject(j, "ok", true);
    return j;
  }
  return rpc(path, b, authorized(token));
}
cJSON *rpc(const std::string &path, const cJSON *b, bool authed) {
  if (path == "/api/status") {
    auto *j = networkStatus();
    cJSON_AddBoolToObject(j, "ok", true);
    cJSON_AddStringToObject(j, "version", version().c_str());
    cJSON_AddNumberToObject(j, "api_version", 2);
    cJSON_AddStringToObject(j, "hostname", settings().hostname.c_str());
    cJSON_AddItemToObject(j, "printer", printerStatus());
    cJSON_AddNumberToObject(j, "uptime", nowMs() / 1000);
    return j;
  }
  if (!authed) {
    auto *j = error("Bitte am Gerät anmelden");
    cJSON_AddNumberToObject(j, "status", 401);
    return j;
  }
  if (path.rfind("/api/jobs/", 0) == 0)
    return jobRpc(path, b);
  if (path == "/api/wifi/scan")
    return scanNetworks(flag(b, "start"));
  if (path == "/api/mcp") return mcpSettings(str(b, "action"), str(b, "digest"));
  if (path == "/api/config") {
    auto s = settings();
    if (!b || !flag(b, "save")) {
      auto *j = cJSON_CreateObject();
      cJSON_AddBoolToObject(j, "ok", true);
      cJSON_AddStringToObject(j, "hostname", s.hostname.c_str());
      cJSON_AddStringToObject(j, "ssid", s.ssid.c_str());
      cJSON_AddStringToObject(j, "repository", s.repository.c_str());
      cJSON_AddItemToObject(j, "mcp", mcpSettings(""));
      cJSON_AddBoolToObject(j, "release_token_set", !s.releaseToken.empty());
      return j;
    }
    auto next = s;
    if (cJSON_HasObjectItem(b, "ssid")) {
      next.ssid = str(b, "ssid");
      if (next.ssid.size() > 32)
        return error("SSID zu lang");
    }
    if (cJSON_HasObjectItem(b, "hostname")) {
      next.hostname = str(b, "hostname");
      if (!p700::validHostname(next.hostname))
        return error("Hostname ungültig");
    }
    if (!str(b, "wifi_password").empty())
      next.wifiPassword = str(b, "wifi_password");
    if (flag(b, "open_wifi"))
      next.wifiPassword.clear();
    if (!next.wifiPassword.empty() &&
        (next.wifiPassword.size() < 8 || next.wifiPassword.size() > 63))
      return error("WLAN-Passwort: 8–63 Zeichen");
    if (cJSON_HasObjectItem(b, "repository")) {
      next.repository = str(b, "repository");
      if (!next.repository.empty() && !p700::validRepository(next.repository))
        return error("HTTPS-Repository ungültig");
      if (p700::origin(next.repository) != p700::origin(s.repository))
        next.releaseToken.clear();
    }
    if (!str(b, "release_token").empty()) {
      next.releaseToken = str(b, "release_token");
      if (next.releaseToken.size() > 256 ||
          next.releaseToken.find_first_of("\r\n") != std::string::npos)
        return error("Lesetoken ungültig");
    }
    if (flag(b, "clear_release_token"))
      next.releaseToken.clear();
    auto pass = str(b, "password");
    if (!pass.empty()) {
      if (pass.size() < 8 || pass.size() > 128)
        return error("Gerätepasswort: 8–128 Zeichen");
      setPassword(next, pass);
    }
    if (!beginMaintenance())
      return error("Druck, WLAN-Wechsel oder Update aktiv");
    auto result = saveSettings(next);
    cJSON *j = nullptr;
    if (result == ESP_OK) {
      if (next.ssid != s.ssid || next.wifiPassword != s.wifiPassword ||
          next.hostname != s.hostname)
        j = scheduleNetworkChange(s, next);
      else {
        j = cJSON_CreateObject();
        cJSON_AddBoolToObject(j, "ok", true);
      }
    } else
      j = error("Einstellungen konnten nicht gespeichert werden");
    if (result == ESP_OK && !pass.empty()) {
      std::lock_guard<std::mutex> g(authLock);
      sessions.clear();
    }
    endMaintenance();
    return j;
  }
  if (path == "/api/update")
    return otaStatus();
  if (path == "/api/update/check" || path == "/api/update/install") {
    bool ok = path == "/api/update/check" ? otaCheck() : otaInstall();
    if (!ok)
      return error("Druck/WLAN/Update aktiv oder kein Update verfügbar");
    auto *j = cJSON_CreateObject();
    cJSON_AddBoolToObject(j, "ok", true);
    return j;
  }
  if (path == "/api/update/prepare") {
    std::string e;
    if (!otaPrepare(b, e))
      return error(e);
    auto *j = cJSON_CreateObject();
    cJSON_AddBoolToObject(j, "ok", true);
    return j;
  }
  return error("Unbekannter Endpunkt");
}
} // namespace device
