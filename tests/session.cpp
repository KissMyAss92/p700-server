#include "pt_session.h"
#include <cassert>
#include <cstring>
#include <iostream>
#include <vector>
struct Fake {
  std::vector<std::vector<uint8_t>> commands;
  bool query = false, print = false, fail = false, estimated = false;
  uint32_t replyDelayMs = 0;
  uint8_t width = 12;
  uint8_t notification = 0, tapeColor = 0;
  pt_media_type_t media = PT_MEDIA_LAMINATED;
  unsigned pageRows = 0;
  bool rejectEmptyPage = false;
};
static int send(void *ctx, const uint8_t *b, size_t n) {
  auto &f = *static_cast<Fake *>(ctx);
  f.commands.emplace_back(b, b + n);
  if ((n == 1 && b[0] == 'Z') || (n >= 3 && b[0] == 'G')) ++f.pageRows;
  if (n == 3 && b[0] == 27 && b[1] == 'i' && b[2] == 'S')
    f.query = true;
  if (n == 1 && (b[0] == 12 || b[0] == 26))
    f.print = true;
  return n;
}
static int receive(void *ctx, uint8_t *b, size_t cap, size_t *n, uint32_t timeout) {
  auto &f = *static_cast<Fake *>(ctx);
  *n = 0;
  if (!f.query && !f.print)
    return 0;
  if (f.print && f.rejectEmptyPage && !f.pageRows) {
    f.print = false;
    return 0;
  }
  if (f.query && timeout < f.replyDelayMs)
    return 0;
  assert(cap >= 32);
  std::memset(b, 0, 32);
  b[0] = 0x80;
  b[1] = 0x20;
  b[2] = 'B';
  b[3] = '0';
  b[4] = 'g';
  b[10] = f.width;
  b[11] = f.media;
  b[18] = f.print ? PT_STATUS_PRINTING_DONE : PT_STATUS_REPLY;
  b[22] = f.notification;
  b[24] = f.tapeColor;
  if (f.print && f.estimated) {
    b[18] = PT_STATUS_PHASE_CHANGE;
    b[19] = PT_PHASE_PRINTING;
  }
  if (f.print && f.fail) {
    b[18] = PT_STATUS_ERROR_OCCURRED;
    b[8] = PT_ERR1_CUTTER_JAM;
  }
  f.query = f.print = false;
  f.pageRows = 0;
  *n = 32;
  return 0;
}
int main() {
  Fake f;
  pt_transport_t t{send, receive, &f};
  pt_session_options_t o;
  pt_session_options_default(&o);
  pt_status_t status{};
  f.replyDelayMs = 1500;
  o.status_timeout_ms = 1000;
  assert(pt_session_query_status(&t, &status, &o) == PT_ERR_TIMEOUT);
  o.status_timeout_ms = 5000;
  assert(pt_session_query_status(&t, &status, &o) == PT_OK);
  assert(status.media_width_mm == 12);
  f.replyDelayMs = 0;
  uint8_t raster[32]{};
  for (int i = 0; i < 3; i++) {
    o.continuation = i > 0;
    o.last_page = i == 2;
    o.no_chain_print = true;
    assert(pt_session_print_raster(&t, raster, 2, 12, &o) == PT_OK);
  }
  unsigned init = 0, invalidate = 0, ff = 0, last = 0;
  std::vector<unsigned> firstFlags, chain, cuts;
  for (const auto &c : f.commands) {
    if (c.size() == 2 && c[0] == 27 && c[1] == '@')
      init++;
    if (c.size() == 100)
      invalidate++;
    if (c.size() == 1 && c[0] == 12)
      ff++;
    if (c.size() == 1 && c[0] == 26)
      last++;
    if (c.size() == 13 && c[2] == 'z')
      firstFlags.push_back(c[11]);
    if (c.size() == 4 && c[2] == 'M') cuts.push_back(c[3]);
    if (c.size() == 4 && c[2] == 'K')
      chain.push_back(c[3]);
  }
  assert(init == 1 && invalidate == 1 && ff == 2 && last == 1);
  assert((firstFlags == std::vector<unsigned>{0, 1, 1}));
  assert((chain == std::vector<unsigned>{8, 8, 8}));
  assert((cuts == std::vector<unsigned>{0x40, 0x40, 0x40}));
  for (auto media : {PT_MEDIA_NON_LAMINATED, PT_MEDIA_HEATSHRINK_2_1}) {
    f.commands.clear();
    f.width = 18;
    f.media = media;
    o.expected_media_type = media;
    assert(pt_session_print_raster(&t, raster, 2, 18, &o) == PT_OK);
    bool found = false;
    for (const auto &c : f.commands)
      if (c.size() == 13 && c[2] == 'z') {
        assert(c[4] == media && c[5] == 18);
        found = true;
      }
    assert(found);
    o.expected_media_type = PT_MEDIA_LAMINATED;
    assert(pt_session_print_raster(&t, raster, 2, 18, &o) == PT_ERR_MEDIA_MISMATCH);
  }
  o.expected_media_type = PT_MEDIA_HEATSHRINK_2_1;
  assert(pt_session_print_raster(&t, raster, 3543, 18, &o) == PT_ERR_INVALID_ARG);
  f.media = PT_MEDIA_INCOMPATIBLE;
  o.expected_media_type = PT_MEDIA_NONE;
  assert(pt_session_print_raster(&t, raster, 2, 18, &o) == PT_ERR_MEDIA_MISMATCH);
  f.media = PT_MEDIA_LAMINATED;
  f.width = 12;
  f.fail = true;
  assert(pt_session_print_raster(&t, raster, 2, 12, &o) == PT_ERR_CUTTER_JAM);
  f.fail = false;
  f.estimated = true;
  bool estimated = false;
  o.on_event_user = &estimated;
  o.on_event = [](const char *event, void *user) {
    if (std::strcmp(event, "estimated print time elapsed") == 0)
      *static_cast<bool *>(user) = true;
  };
  assert(pt_session_print_raster(&t, raster, 2, 12, &o) == PT_OK);
  assert(estimated);
  f.estimated = false;
  f.width = 6;
  f.commands.clear();
  pt_session_options_default(&o);
  o.expected_media_type = PT_MEDIA_LAMINATED;
  o.no_chain_print = false;
  o.recover_always_on = false;
  uint8_t shop[149 * 16]{};
  shop[14 * 16 + 7] = 0x80;
  assert(pt_session_print_raster(&t, shop, 149, 6, &o) == PT_OK);
  o.preserve_tape = true;
  assert(pt_session_print_raster(&t, shop, 149, 6, &o) == PT_OK);
  f.rejectEmptyPage = true;
  const auto beforeFlush = f.commands.size();
  assert(pt_session_flush_chain(&t, 6, &o) == PT_OK);
  unsigned flushRows = 0;
  for (size_t i = beforeFlush; i < f.commands.size(); ++i) {
    const auto &command = f.commands[i];
    if (command == std::vector<uint8_t>{'Z'}) ++flushRows;
    if (command.size() == 4 && command[2] == 'K')
      assert(command[3] == 0); // Never feed/cut the blank helper itself.
    assert(command != (std::vector<uint8_t>{27, '@'}));
  }
  assert(flushRows == 3);
  init = invalidate = last = ff = 0;
  std::vector<unsigned> rows, zeroes;
  unsigned rowCount = 0;
  cuts.clear();
  chain.clear();
  firstFlags.clear();
  for (const auto &c : f.commands) {
    if (c == std::vector<uint8_t>{27, '@'}) ++init;
    if (c.size() == 100) ++invalidate;
    if (c == std::vector<uint8_t>{12}) ++ff;
    if (c == std::vector<uint8_t>{26}) {
      ++last;
      zeroes.push_back(rowCount);
      rowCount = 0;
    }
    if (c == std::vector<uint8_t>{'Z'} || c[0] == 'G') ++rowCount;
    if (c.size() == 13 && c[2] == 'z') {
      rows.push_back(c[7]);
      firstFlags.push_back(c[11]);
      assert(!(c[3] & 0x80)); // No printer-side automatic recovery.
    }
    if (c.size() == 4 && c[2] == 'M') cuts.push_back(c[3]);
    if (c.size() == 4 && c[2] == 'K') chain.push_back(c[3]);
    if (c.size() == 5 && c[2] == 'd') assert(c[3] == 14 && c[4] == 0);
  }
  assert(init == 1 && invalidate == 1 && ff == 0 && last == 3);
  assert((rows == std::vector<unsigned>{149, 149, 3}) && rows == zeroes);
  assert((firstFlags == std::vector<unsigned>{0, 0, 0}));
  assert((cuts == std::vector<unsigned>{0x40, 0x40, 0x40}));
  assert((chain == std::vector<unsigned>{0, 0, 0}));
  f.commands.clear();
  f.notification = PT_NOTIF_COVER_CLOSED;
  assert(pt_session_flush_chain(&t, 6, &o) == PT_ERR_COVER_OPEN);
  assert(f.commands.size() == 2); // Mode and status only.
  f.notification = 0;
  f.tapeColor = 2;
  o.match_tape_colors = true;
  assert(pt_session_flush_chain(&t, 6, &o) == PT_ERR_MEDIA_MISMATCH);
  f.tapeColor = 0;
  pt_status_t snapshot{};
  for (auto media : {PT_MEDIA_LAMINATED, PT_MEDIA_NON_LAMINATED, PT_MEDIA_HEATSHRINK_2_1}) {
    for (unsigned width : {4, 6, 9, 12, 18, 24}) {
      if (width == 4 && media == PT_MEDIA_HEATSHRINK_2_1) continue;
      f.width = o.expected_width = width;
      f.media = o.expected_media_type = media;
      assert(pt_session_print_raster(&t, shop, 149, width, &o) == PT_OK);
      assert(pt_session_flush_chain(&t, width, &o) == PT_OK);
      f.width = width == 12 ? 6 : 12;
      assert(pt_session_query_status(&t, &snapshot, &o) == PT_ERR_MEDIA_MISMATCH);
      f.width = width;
      f.media = media == PT_MEDIA_LAMINATED ? PT_MEDIA_NON_LAMINATED : PT_MEDIA_LAMINATED;
      assert(pt_session_query_status(&t, &snapshot, &o) == PT_ERR_MEDIA_MISMATCH);
    }
  }
  f.width = o.expected_width = 6;
  f.media = o.expected_media_type = PT_MEDIA_LAMINATED;
  f.fail = true;
  assert(pt_session_flush_chain(&t, 6, &o) == PT_ERR_CUTTER_JAM);
  std::cout << "Native session: one initialization, continuation flags, FF "
               "intermediates, final Ctrl-Z/feed cutter error and explicit "
               "estimated completion passed\n";
}
