#include "boot_button.hpp"
#include <cassert>
#include <iostream>

using p700::BootAction;
using p700::BootButton;
int main() {
  BootButton button;
  auto sample = [&](bool down, uint64_t at, BootAction expected = BootAction::None) {
    assert(button.update(down, at) == expected);
  };
  sample(false, 0);
  sample(false, 60);
  // Contact bounce on both edges produces exactly one short action on release.
  sample(true, 100);
  sample(false, 120);
  sample(true, 140);
  sample(true, 200);
  sample(false, 300);
  sample(true, 320);
  sample(false, 340);
  sample(false, 400, BootAction::FlushChain);
  sample(false, 600);
  // A long hold only opens pairing, even if held for many more seconds.
  sample(true, 1000);
  sample(true, 1060);
  sample(true, 2999);
  sample(true, 3000, BootAction::Pair);
  sample(true, 8000);
  sample(false, 8020);
  sample(false, 8080);
  // Brief glitches are ignored.
  sample(true, 9000);
  sample(false, 9020);
  sample(false, 9080);
  // Release just below/at the hold threshold is classified by release time.
  sample(true, 10000);
  sample(true, 10060);
  sample(false, 11999);
  sample(false, 12060, BootAction::FlushChain);
  sample(true, 13000);
  sample(true, 13060);
  sample(false, 15000);
  sample(false, 15060, BootAction::Pair);
  // A startup hold must never cause pairing or a flush, including on release.
  BootButton held;
  assert(held.update(true, 0) == BootAction::None);
  assert(held.update(true, 5000) == BootAction::None);
  assert(held.update(false, 5100) == BootAction::None);
  assert(held.update(false, 5160) == BootAction::None);
  assert(held.update(true, 5300) == BootAction::None);
  assert(held.update(true, 5360) == BootAction::None);
  assert(held.update(false, 5500) == BootAction::None);
  assert(held.update(false, 5560) == BootAction::FlushChain);
  std::cout << "BOOT button: debounced short/long press, one action per hold, "
               "threshold and startup hold passed\n";
}
