#pragma once
#include "cJSON.h"
#include <cstdint>
#include <memory>
#include <string>
#include <vector>
namespace device {
using Json = std::unique_ptr<cJSON, decltype(&cJSON_Delete)>;
inline Json json(cJSON *v) { return Json(v, cJSON_Delete); }
inline std::string str(const cJSON *j, const char *k) {
  auto *v = cJSON_GetObjectItemCaseSensitive(j, k);
  return cJSON_IsString(v) ? v->valuestring : "";
}
inline double num(const cJSON *j, const char *k, double fallback = 0) {
  auto *v = cJSON_GetObjectItemCaseSensitive(j, k);
  return cJSON_IsNumber(v) ? v->valuedouble : fallback;
}
inline bool flag(const cJSON *j, const char *k) {
  return cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, k));
}
std::string version();
cJSON *printerStatus();
cJSON *error(const std::string &message);
cJSON *jobRpc(const std::string &, const cJSON *);
cJSON *submitLabel(cJSON *meta, std::vector<uint8_t> raster);
cJSON *submitChainControl(const cJSON *args, bool recover);
cJSON *flushChainFromButton();
} // namespace device
