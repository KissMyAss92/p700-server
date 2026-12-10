#pragma once
#include "cJSON.h"
#include <cstddef>

namespace device {
bool mcpVersion(const char *);
bool boundedMcpJson(const char *, size_t);
cJSON *mcpRequest(const cJSON *request, int &httpStatus);
} // namespace device
