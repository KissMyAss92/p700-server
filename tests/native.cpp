#include "core.hpp"
#include "jobs.hpp"
#include "printer_link.hpp"
#include "web_auth.hpp"
#include "pt_protocol.h"
#include <cassert>
#include <iostream>
int main() {
  const std::string token(48, 'a');
  assert(p700::browserSession("other=x; p700_session=" + token) == token);
  assert(p700::browserSession("p700_session=bad").empty());
  assert(p700::browserSession("p700_session=" + token + "; p700_session=" + token).empty());
  assert(p700::browserSession("not_p700_session=" + token).empty());
  assert(p700::loginAsset("/login.js"));
  assert(!p700::loginAsset("/app.js"));
  assert(!p700::loginAsset("/index.html"));
  using namespace p700;
  PrinterLink link;
  assert(!link.ready(0));
  link.observeUsb(true);
  assert(link.connected && !link.ready(0) && link.connections == 1);
  link.observeStatus(PT_OK, 100);
  link.observeStatus(PT_ERR_TIMEOUT, 1100);
  assert(link.connected && link.ready(1100) && link.lastStatusMs == 100);
  assert(link.timeouts == 1 && link.disconnects == 0);
  assert(!link.ready(10101)); // No indefinite readiness on stale tape data.
  link.observeStatus(PT_OK, 11000);
  assert(link.ready(11000));
  link.observeStatus(PT_ERR_TRANSPORT, 11100);
  assert(link.connected && !link.ready(11100) && link.failures == 1);
  link.observeUsb(false);
  assert(!link.connected && !link.hasStatus && link.disconnects == 1);
  link.observeUsb(false);
  link.observeUsb(true);
  assert(link.connections == 2 && link.disconnects == 1);
  assert(!link.ready(11200)); // Reattachment cannot reuse the old tape status.
  link.observeStatus(PT_OK, 11300);
  assert(link.ready(11300));
  assert(crc32((const uint8_t *)"123456789", 9) == 0xcbf43926);
  const uint8_t data[32] = {1, 2, 3, 4};
  RasterUpload u;
  assert(!u.begin("bad", 32, 0));
  assert(!u.begin("valid-id", MaxRaster + 16, 0));
  assert(!u.begin("valid-id", 17, 0));
  assert(u.begin("valid-id", 32, crc32(data, 32)));
  assert(!u.complete());
  assert(!u.append("wrong-id", 0, data, 16));
  assert(!u.append("valid-id", 16, data, 16));
  assert(u.append("valid-id", 0, data, 16));
  assert(u.append("valid-id", 0, data, 16));
  uint8_t changed[16] = {9};
  assert(!u.append("valid-id", 0, changed, 16));
  assert(u.append("valid-id", 16, data + 16, 16));
  assert(u.complete());
  assert(!u.append("valid-id", 32, data, 1));
  u.clear();
  assert(!u.complete());
  assert(u.begin("valid-id", 32, 1));
  assert(u.append("valid-id", 0, data, 32));
  assert(!u.complete());
  RasterUpload batch;
  assert(batch.begin("batch-id", MaxRaster + 16, 0, MaxBatch));
  assert(!batch.begin("another-id", MaxBatch + 16, 0, MaxBatch));
  Manifest m{"0.1.1",
             Hardware,
             Layout,
             std::string(64, 'a'),
             "https://gitea.example.org/a/b/image.bin",
             "",
             1,
             1,
             4096};
  std::string error;
  assert(eligible(m, "0.1.0", error));
  assert(!eligible(m, "0.1.1", error));
  m.hardware = "esp32";
  assert(!eligible(m, "0.1.0", error));
  m.hardware = Hardware;
  m.layout = "n16-ab6m-v1";
  assert(!eligible(m, "0.1.0", error));
  assert(origin("https://user:pass@example.com/repo").empty());
  assert(!validRepository("http://example.com/a/b"));
  assert(validRepository("https://gitea.example.org/Niun/p700-server"));
  for (unsigned width : {4, 6, 9, 12, 18, 24}) {
    pt_tape_geometry_t g{};
    assert(pt_tape_geometry_tze(width, &g) == PT_OK);
    assert(g.left_margin_pins + g.print_pins + g.right_margin_pins == 128);
  }
  pt_tape_geometry_t g{};
  assert(pt_tape_geometry_tze(17, &g) != PT_OK);
  std::cout << "Native: upload ordering/idempotence, CRC, OTA compatibility "
               "and tape geometry passed\n";
}
