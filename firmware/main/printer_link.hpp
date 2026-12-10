#pragma once
#include "pt_protocol.h"
#include <cstdint>

namespace p700 {
// USB attachment and a reply to ESC i S are independent observations.
// A recent reply may be used to prepare a job; the print session checks
// the actual media again before sending any raster data.
struct PrinterLink {
  bool connected = false, hasStatus = false;
  uint64_t lastStatusMs = 0;
  unsigned connections = 0, disconnects = 0, timeouts = 0, failures = 0;
  int lastError = PT_OK;

  void observeUsb(bool attached) {
    if (attached == connected)
      return;
    connected = attached;
    attached ? ++connections : ++disconnects;
    hasStatus = false;
    lastError = PT_OK;
  }
  void observeStatus(int error, uint64_t now) {
    lastError = error;
    if (error == PT_OK && connected) {
      hasStatus = true;
      lastStatusMs = now;
    } else if (error == PT_ERR_TIMEOUT) {
      ++timeouts;
    } else if (error != PT_OK) {
      ++failures;
    }
  }
  bool ready(uint64_t now) const {
    return connected && hasStatus && now - lastStatusMs <= 10000 &&
           (lastError == PT_OK || lastError == PT_ERR_TIMEOUT);
  }
};
} // namespace p700
