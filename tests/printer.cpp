// Real queue, MCP device entry points and raster session with fake USB and NVS.
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <vector>

using esp_err_t = int;
struct httpd_req_t;
using nvs_handle_t = int;
constexpr int ESP_OK = 0, ESP_ERR_NO_MEM = 1, ESP_ERR_NVS_NOT_FOUND = 2;
constexpr int NVS_READWRITE = 1, pdPASS = 1;
#define ESP_ERROR_CHECK(expr) assert((expr) == ESP_OK)
#define pdMS_TO_TICKS(ms) (ms)

static std::vector<uint8_t> flash;
static bool failWrite;
static void (*task)(void *);
static int nvs_open(const char *, int, nvs_handle_t *) { return ESP_OK; }
static int nvs_get_blob(nvs_handle_t, const char *, void *value, size_t *size) {
  if (flash.empty())
    return ESP_ERR_NVS_NOT_FOUND;
  assert(*size == flash.size());
  std::memcpy(value, flash.data(), *size);
  return ESP_OK;
}
static int nvs_set_blob(nvs_handle_t, const char *, const void *value, size_t size) {
  if (failWrite)
    return ESP_ERR_NO_MEM;
  const auto *data = static_cast<const uint8_t *>(value);
  flash.assign(data, data + size);
  return ESP_OK;
}
static int nvs_commit(nvs_handle_t) { return ESP_OK; }
static void esp_fill_random(void *value, size_t size) { std::memset(value, 1, size); }
static int xTaskCreate(void (*handler)(void *), const char *, unsigned, void *,
                       int, void *) {
  task = handler;
  return pdPASS;
}
static void vTaskDelay(unsigned delay);

#include "../firmware/main/printer.cpp"

struct pt_transport_usb_host {
  bool attached = true, status = false, finished = false, jam = false;
  unsigned width = 6, media = PT_MEDIA_LAMINATED;
  unsigned sent = 0, inits = 0, rows = 0, cover = 0;
  std::vector<unsigned> pages;
};
static pt_transport_usb_host fake;
static uint64_t clockMs;
uint64_t device::nowMs() { return clockMs; }
bool device::networkChanging() { return false; }
std::string device::randomHex(size_t n) {
  static unsigned counter;
  const auto suffix = std::to_string(++counter);
  return std::string(n * 2 - suffix.size(), '0') + suffix;
}

static int send(void *, const uint8_t *bytes, size_t n) {
  if (n == 3 && bytes[2] == 'S')
    fake.status = true;
  if (n == 2 && bytes[0] == 27 && bytes[1] == '@')
    ++fake.inits;
  if (bytes[0] == 'Z' || bytes[0] == 'G')
    ++fake.rows;
  if (n == 1 && bytes[0] == 26) {
    ++fake.sent;
    fake.finished = true;
    fake.pages.push_back(fake.rows);
    fake.rows = 0;
  }
  return n;
}
static int receive(void *, uint8_t *bytes, size_t, size_t *n, uint32_t) {
  assert(fake.status || fake.finished);
  std::memset(bytes, 0, 32);
  bytes[0] = 0x80;
  bytes[4] = PT_MODEL_P700;
  bytes[10] = fake.width;
  bytes[11] = fake.media;
  bytes[18] = fake.finished ? PT_STATUS_PRINTING_DONE : PT_STATUS_REPLY;
  if (fake.finished && fake.jam) {
    bytes[18] = PT_STATUS_ERROR_OCCURRED;
    bytes[8] = PT_ERR1_CUTTER_JAM;
  }
  bytes[22] = fake.cover;
  fake.cover = 0;
  fake.status = fake.finished = false;
  *n = 32;
  return 0;
}
pt_transport_usb_host_t *pt_transport_usb_host_open(uint32_t) {
  return fake.attached ? &fake : nullptr;
}
bool pt_transport_usb_host_alive(const pt_transport_usb_host_t *) { return fake.attached; }
void pt_transport_usb_host_close(pt_transport_usb_host_t *) {}
bool pt_transport_usb_host_plite_seen() { return false; }
uint32_t pt_transport_usb_host_empty_packets(const pt_transport_usb_host_t *) { return 0; }
pt_transport_t pt_transport_usb_host_transport(pt_transport_usb_host_t *) {
  return {send, receive, nullptr};
}

using namespace device;
static Json chainStatus() {
  const auto status = json(printerStatus());
  return json(cJSON_Duplicate(cJSON_GetObjectItem(status.get(), "chain"), true));
}
static Json arguments(const char *id) {
  auto args = json(cJSON_CreateObject());
  cJSON_AddStringToObject(args.get(), "id", id);
  return args;
}
static void withEpoch(cJSON *args, const std::string &epoch) {
  cJSON_AddStringToObject(args, "chain_epoch", epoch.c_str());
}
static Json label(const char *id, bool chained = true, const std::string &epoch = {}) {
  auto args = arguments(id);
  cJSON_AddNumberToObject(args.get(), "width", fake.width);
  cJSON_AddNumberToObject(args.get(), "media_type", fake.media);
  if (chained) {
    cJSON_AddStringToObject(args.get(), "cut_mode", "chain");
    withEpoch(args.get(), epoch.empty() ? str(chainStatus().get(), "epoch") : epoch);
  }
  return json(submitLabel(args.get(), std::vector<uint8_t>((fake.width == 6 ? 149 : 320) * 16)));
}
static Json control(const char *id, bool recover = false, const std::string &epoch = {}) {
  auto args = arguments(id);
  withEpoch(args.get(), epoch.empty() ? str(chainStatus().get(), "epoch") : epoch);
  if (recover)
    cJSON_AddTrueToObject(args.get(), "confirm_band_cleared");
  return json(submitChainControl(args.get(), recover));
}
static Json receipt(const char *id) {
  return json(jobRpc("/api/jobs/status", arguments(id).get()));
}
static std::string field(const char *id, const char *key) {
  return str(receipt(id).get(), key);
}
static void clearAndRecover(const char *id) {
  assert(str(control(id, true).get(), "state") == "done");
  assert(str(control(id, true).get(), "state") == "done");
  assert(str(chainStatus().get(), "state") == "idle");
}
static void webDiscard(const char *code, const char *tail) {
  auto args = arguments("web-print");
  cJSON_AddNumberToObject(args.get(), "width", fake.width);
  cJSON_AddNumberToObject(args.get(), "bytes", 320 * 16);
  cJSON_AddNumberToObject(args.get(), "crc32", 0);
  auto prepare = [&] { return json(jobRpc("/api/jobs/prepare", args.get())); };
  const auto blocked = prepare();
  assert(str(blocked.get(), "error_code") == code);
  const auto token = str(blocked.get(), "discard_token");
  assert(!token.empty());
  cJSON_AddTrueToObject(args.get(), "confirm_band_cleared");
  assert(str(prepare().get(), "error_code") == "chain_changed");
  cJSON_AddStringToObject(args.get(), "discard_token", token.c_str());
  assert(str(prepare().get(), "state") == "receiving");
  assert(field(tail, "delivery") == "unverified");
  assert(str(chainStatus().get(), "state") == "idle");
  assert(str(label("race-job").get(), "error_code") == "printer_busy");
  assert(flag(json(jobRpc("/api/jobs/cancel", args.get())).get(), "ok"));
  assert(str(prepare().get(), "error_code") == "chain_changed");
}
struct TestComplete {};
static void vTaskDelay(unsigned delay) {
  static unsigned tick;
  static std::string oldEpoch;
  static std::string buttonFlush;
  clockMs += delay + 2000;
  switch (++tick) {
  case 1:
    {
      const auto status = chainStatus();
      assert(flag(status.get(), "supported"));
      assert(!cJSON_GetObjectItemCaseSensitive(status.get(), "experimental"));
    }
    assert(str(label("label-001").get(), "state") == "queued");
    assert(str(label("label-001").get(), "state") == "queued");
    assert(str(label("standard1", false).get(), "error_code") == "chain_open");
    assert(!beginMaintenance());
    break;
  case 2:
    assert(field("label-001", "delivery") == "pending" && fake.sent == 1);
    assert(cJSON_GetArraySize(cJSON_GetObjectItem(chainStatus().get(), "pending")) == 1);
    assert(str(label("label-002").get(), "state") == "queued");
    assert(str(control("flush-001").get(), "state") == "queued");
    assert(str(control("flush-001").get(), "state") == "queued");
    assert(str(label("flush-001").get(), "error_code") == "id_conflict");
    break;
  case 3:
    assert(field("label-001", "delivery") == "released");
    assert(field("label-002", "delivery") == "pending" && fake.sent == 2);
    assert(field("label-002", "released_job_id") == "label-001");
    break;
  case 4:
    assert(field("label-002", "delivery") == "released");
    assert(str(control("flush-001").get(), "released_job_id") == "label-002");
    assert(str(control("flush-002").get(), "state") == "done");
    assert((fake.pages == std::vector<unsigned>{149, 149, 3}) && fake.inits == 1);
    assert(str(label("label-003").get(), "state") == "queued");
    break;
  case 5:
    assert(field("label-003", "delivery") == "pending" && fake.sent == 4);
    assert(str(control("flush-003").get(), "state") == "queued");
    fake.attached = false;
    break;
  case 6:
    assert(str(chainStatus().get(), "reason") == "usb_disconnected");
    assert(field("label-003", "delivery") == "unknown");
    assert(str(json(flushChainFromButton()).get(), "error_code") == "chain_position_unknown");
    assert(field("flush-003", "error_code") == "chain_position_unknown");
    assert(str(control("flush-003").get(), "state") == "error");
    fake.attached = true;
    break;
  case 7:
    assert(fake.sent == 4);
    clearAndRecover("recover-1");
    assert(field("label-003", "delivery") == "unverified");
    assert(str(label("label-004").get(), "state") == "queued");
    break;
  case 8:
    assert(field("label-004", "delivery") == "pending");
    assert(str(control("flush-004").get(), "state") == "queued");
    jobs.clear();
    loadChain(); // Reload the persisted open chain and queued flush at boot.
    assert(str(chainStatus().get(), "reason") == "esp_restarted");
    assert(str(control("flush-004").get(), "state") == "error");
    assert(str(label("label-004").get(), "delivery") == "unknown");
    assert(fake.sent == 5);
    webDiscard("chain_position_unknown", "label-004");
    assert(str(label("label-005").get(), "state") == "queued");
    break;
  case 9:
    assert(field("label-005", "delivery") == "pending");
    fake.cover = PT_NOTIF_COVER_CLOSED;
    break;
  case 10:
    assert(str(chainStatus().get(), "reason") == "tape_changed");
    assert(field("label-005", "delivery") == "unknown");
    assert(fake.sent == 6);
    assert(str(control("recover-3", true).get(), "error_code") == "printer_not_ready");
    break;
  case 11:
    clearAndRecover("recover-3");
    assert(str(label("label-006").get(), "state") == "queued");
    break;
  case 12:
    assert(field("label-006", "delivery") == "pending" && fake.sent == 7);
    fake.jam = true;
    assert(str(control("flush-006").get(), "state") == "queued");
    break;
  case 13:
    assert(field("label-006", "delivery") == "unknown");
    assert(str(control("flush-006").get(), "error_code") == "printer_error");
    assert(fake.sent == 8);
    assert(str(control("recover-4", true).get(), "error_code") == "printer_not_ready");
    fake.jam = false;
    break;
  case 14:
    clearAndRecover("recover-4");
    oldEpoch = str(chainStatus().get(), "epoch");
    for (int i = 0; i < 40; ++i) {
      const auto id = "no-motion-" + std::to_string(i);
      assert(str(control(id.c_str()).get(), "state") == "done");
    }
    assert(str(chainStatus().get(), "epoch") != oldEpoch);
    assert(str(control("flush-001", false, oldEpoch).get(), "error_code") ==
           "chain_epoch_expired");
    assert(!flag(receipt("label-006").get(), "ok"));
    assert(fake.sent == 8);
    {
      const auto saved = flash;
      assert(str(json(flushChainFromButton()).get(), "state") == "idle");
      assert(flash == saved);
    }
    assert(str(label("button-01").get(), "state") == "queued");
    buttonFlush = str(json(flushChainFromButton()).get(), "id");
    assert(buttonFlush.find("boot-flush-") == 0);
    assert(str(json(flushChainFromButton()).get(), "id") == buttonFlush);
    assert(field(buttonFlush.c_str(), "state") == "queued");
    assert(jobs.back()->id == buttonFlush);
    break;
  case 15:
    assert(field("button-01", "delivery") == "pending" && fake.sent == 9);
    assert(str(json(flushChainFromButton()).get(), "id") == buttonFlush);
    break;
  case 16:
    assert(field("button-01", "delivery") == "released" && fake.sent == 10);
    assert(field(buttonFlush.c_str(), "released_job_id") == "button-01");
    assert(fake.pages.back() == 3);
    assert(str(json(flushChainFromButton()).get(), "state") == "idle");
    // The button obeys upload/update, readiness and FIFO capacity checks.
    assert(str(label("button-02").get(), "state") == "queued");
    maint = true;
    assert(str(json(flushChainFromButton()).get(), "error_code") == "printer_busy");
    maint = false;
    status.error1 = PT_ERR1_CUTTER_JAM;
    assert(str(json(flushChainFromButton()).get(), "error_code") == "printer_not_ready");
    status.error1 = 0;
    assert(str(label("button-03").get(), "state") == "queued");
    assert(str(label("button-04").get(), "state") == "queued");
    assert(str(label("button-05").get(), "state") == "queued");
    assert(str(json(flushChainFromButton()).get(), "error_code") == "queue_full");
    buttonFlush.clear();
    break;
  case 17:
    assert(fake.sent == 11);
    buttonFlush = str(json(flushChainFromButton()).get(), "id");
    assert(field(buttonFlush.c_str(), "state") == "queued");
    break;
  case 18:
  case 19:
  case 20:
    assert(str(json(flushChainFromButton()).get(), "id") == buttonFlush);
    break;
  case 21:
    assert(fake.sent == 15);
    assert(field("button-05", "delivery") == "released");
    assert(field(buttonFlush.c_str(), "released_job_id") == "button-05");
    assert(str(json(flushChainFromButton()).get(), "state") == "idle");
    fake.width = 12;
    break;
  case 22:
    assert(str(label("wide-tze").get(), "state") == "queued");
    break;
  case 23:
    assert(fake.pages.back() == 320);
    webDiscard("chain_open", "wide-tze");
    fake.media = PT_MEDIA_NON_LAMINATED;
    break;
  case 24:
    assert(str(label("plain-tze").get(), "state") == "queued");
    break;
  case 25:
    assert(str(json(flushChainFromButton()).get(), "state") == "queued");
    break;
  case 26:
    assert(field("plain-tze", "delivery") == "released");
    fake.width = 18;
    fake.media = PT_MEDIA_HEATSHRINK_2_1;
    break;
  case 27:
    assert(str(label("heat-shrink").get(), "state") == "queued");
    break;
  case 28:
    assert(str(control("flush-hse").get(), "state") == "queued");
    break;
  case 29:
    assert(field("heat-shrink", "delivery") == "released");
    assert(str(label("label-007").get(), "state") == "queued");
    failWrite = true; // A queued record that cannot enter Printing never moves.
    break;
  case 30:
    assert(fake.sent == 20);
    assert(str(chainStatus().get(), "reason") == "chain_storage_error");
    assert(field("label-007", "state") == "error");
    assert(str(json(flushChainFromButton()).get(), "error_code") == "chain_storage_error");
    throw TestComplete{};
  }
}

int main() {
  startPrinter();
  try {
    task(nullptr);
  } catch (const TestComplete &) {
    std::cout << "Printer queue: FIFO chain and flush, durable idempotence, USB, "
                 "restart, tape change, cutter error, recovery, BOOT flush and NVS failure passed\n";
  }
}
