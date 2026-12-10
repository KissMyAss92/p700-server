#pragma once
#include "print_api.hpp"
#include "core.hpp"
#include "esp_err.h"
#include "esp_http_server.h"
#include <cstdint>
#include <memory>
#include <string>
#include <vector>
namespace device {
struct Settings {
  std::string hostname, ssid, wifiPassword, passwordSalt, passwordHash, passwordFastHash,
      releaseToken;
  std::string repository;
};
Settings settings();
esp_err_t saveSettings(const Settings &);
esp_err_t restoreNetworkSettings(const Settings &);
void initStorage();
bool verifyPassword(const std::string &);
void setPassword(Settings &, const std::string &);
uint64_t nowMs();
std::string randomHex(size_t);
std::string sha256(const void *, size_t);
void startNetwork();
void networkTick();
bool networkChanging();
cJSON *scheduleNetworkChange(const Settings &, const Settings &);
cJSON *networkStatus();
cJSON *scanNetworks(bool);
void startPrinter();
bool printerHealthy();
bool beginMaintenance();
void endMaintenance();
bool maintenance();
// Shared RPC layer for HTTP and BLE, including bounded job staging and
// idempotence.
cJSON *rpc(const std::string &path, const cJSON *body, bool authenticated);
bool appendRaster(const std::string &owner, uint32_t offset,
                  const uint8_t *data, size_t n, std::string &error);
void abortStaging(const std::string &owner);
void jobsTick();
void startWeb();
void startMcp();
cJSON *mcpSettings(const std::string &action, const std::string &digest = {});
void startBle();
bool bleHealthy();
void pairingWindow();
void rebootSoon();
void webTick();
cJSON *otaStatus();
bool otaCheck();
bool otaInstall();
bool otaPrepare(const cJSON *, std::string &);
esp_err_t otaUpload(httpd_req_t *);
void otaTick();
bool parseManifest(const cJSON *, p700::Manifest &, std::string &);
cJSON *dispatch(const std::string &, const cJSON *, const std::string &);
bool authorized(const std::string &);
} // namespace device
