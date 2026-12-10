#pragma once
#include <cstdint>

namespace p700 {
enum class BootAction { None, FlushChain, Pair };

class BootButton {
  static constexpr uint64_t DebounceMs = 50, HoldMs = 2000;
  uint64_t changedAt = 0, pressedAt = 0;
  bool initialized = false, raw = false, pressed = false;
  bool armed = false, handled = false;

public:
  BootAction update(bool down, uint64_t now) {
    if (!initialized) {
      initialized = true;
      raw = pressed = down;
      changedAt = now;
      return BootAction::None;
    }
    if (down != raw) {
      raw = down;
      changedAt = now;
    }
    if (now - changedAt >= DebounceMs) {
      if (raw != pressed) {
        pressed = raw;
        if (pressed) {
          pressedAt = changedAt;
          handled = false;
        } else if (armed && !handled) {
          handled = true;
          return changedAt - pressedAt >= HoldMs ? BootAction::Pair
                                                : BootAction::FlushChain;
        }
      }
      if (!raw)
        armed = true; // A button held during startup must first be released.
    }
    if (armed && raw && pressed && !handled && now - pressedAt >= HoldMs) {
      handled = true;
      return BootAction::Pair;
    }
    return BootAction::None;
  }
};
} // namespace p700
