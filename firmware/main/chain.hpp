#pragma once
#include <array>
#include <cstdint>
#include <cstdio>
#include <string>

namespace p700 {
enum class ChainAction : uint8_t { Print, Flush, Recover };
enum class ChainJob : uint8_t { Queued, Printing, Done, Sent, Error, Cancelled };
enum class Delivery : uint8_t { None, Pending, Released, Unknown, Unverified };
enum class ChainIssue : uint8_t {
  None, Restart, UsbLost, TapeChanged, StatusLost, PrinterError, ChainLost, Storage
};

struct ChainReceipt {
  char id[65]{}, previous[65]{};
  ChainAction action = ChainAction::Print;
  ChainJob state = ChainJob::Queued;
  Delivery delivery = Delivery::None;
  ChainIssue issue = ChainIssue::None;
  int16_t printerError = 0;
  bool printed = false, deliveryEstimated = false;
};

// A single NVS blob commits the tape position and its receipts together.
// Raster data stays in RAM and is never replayed automatically at boot.
struct ChainLedger {
  uint32_t format = 1;
  uint32_t count = 0;
  uint64_t epoch = 0;
  ChainIssue issue = ChainIssue::None;
  std::array<ChainReceipt, 32> receipts{};

  std::string epochId() const {
    char buf[17];
    std::snprintf(buf, sizeof buf, "%016llx", (unsigned long long)epoch);
    return buf;
  }
  ChainReceipt *find(const std::string &id) {
    for (unsigned i = 0; i < count; ++i)
      if (id == receipts[i].id)
        return &receipts[i];
    return nullptr;
  }
  ChainReceipt *pending() {
    for (unsigned i = 0; i < count; ++i)
      if (receipts[i].delivery == Delivery::Pending)
        return &receipts[i];
    return nullptr;
  }
  bool reserved() const {
    if (issue != ChainIssue::None)
      return true;
    for (unsigned i = 0; i < count; ++i) {
      const auto &r = receipts[i];
      if (r.delivery == Delivery::Pending || r.state == ChainJob::Queued ||
          r.state == ChainJob::Printing)
        return true;
    }
    return false;
  }
  void losePosition(ChainIssue reason) {
    issue = reason;
    for (unsigned i = 0; i < count; ++i) {
      auto &r = receipts[i];
      if (r.delivery == Delivery::Pending || r.state == ChainJob::Printing) {
        if (r.action == ChainAction::Print)
          r.delivery = Delivery::Unknown;
        r.issue = reason;
      }
      if (r.state == ChainJob::Printing || r.state == ChainJob::Queued) {
        r.issue = r.state == ChainJob::Printing ? reason : ChainIssue::ChainLost;
        r.state = ChainJob::Error;
      }
    }
  }
  void restore() {
    bool interrupted = pending() != nullptr;
    for (unsigned i = 0; i < count; ++i)
      interrupted |= receipts[i].state == ChainJob::Printing;
    if (interrupted)
      losePosition(ChainIssue::Restart);
    for (unsigned i = 0; i < count; ++i)
      if (receipts[i].state == ChainJob::Queued) {
        receipts[i].state = ChainJob::Error;
        receipts[i].issue = ChainIssue::Restart;
      }
  }
  void recover() {
    for (unsigned i = 0; i < count; ++i)
      if (receipts[i].delivery == Delivery::Unknown)
        receipts[i].delivery = Delivery::Unverified;
    issue = ChainIssue::None;
  }
  ChainReceipt &append(const std::string &id, ChainAction action) {
    if (count == receipts.size()) {
      // Retain the latest half and any unresolved older receipt. An evicted
      // request carries the previous epoch and cannot be executed again.
      unsigned retained = 0;
      for (unsigned i = 0; i < count; ++i) {
        auto &r = receipts[i];
        if (i >= receipts.size() / 2 || r.delivery == Delivery::Pending ||
            r.delivery == Delivery::Unknown || r.state == ChainJob::Queued ||
            r.state == ChainJob::Printing)
          receipts[retained++] = r;
      }
      count = retained;
      ++epoch;
    }
    auto &r = receipts[count++];
    r = {};
    id.copy(r.id, sizeof r.id - 1);
    r.action = action;
    return r;
  }
  void complete(ChainReceipt &r, bool estimated) {
    if (auto *tail = pending()) {
      std::snprintf(r.previous, sizeof r.previous, "%s", tail->id);
      tail->delivery = Delivery::Released;
      // Brother status reports the print phase, not the cutter position.
      tail->deliveryEstimated = true;
      if (r.action == ChainAction::Flush)
        r.deliveryEstimated = true;
    }
    r.state = estimated ? ChainJob::Sent : ChainJob::Done;
    if (r.action == ChainAction::Print) {
      r.printed = true;
      r.delivery = Delivery::Pending;
    }
  }
};
} // namespace p700
