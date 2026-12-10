#include "device.hpp"
extern "C" {
#include "host/ble_hs.h"
#include "host/ble_store.h"
#include "host/ble_uuid.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
void ble_store_config_init(void);
}
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include <atomic>
#include <cstring>
#include <mutex>
namespace device {
// Canonical service: 6f4b7000-8e3b-4c89-a301-7a2bd7000001 (control 7001, data
// 7002).
static const ble_uuid128_t service =
    BLE_UUID128_INIT(0x01, 0x00, 0x00, 0xd7, 0x2b, 0x7a, 0x01, 0xa3, 0x89, 0x4c,
                     0x3b, 0x8e, 0x00, 0x70, 0x4b, 0x6f);
static const ble_uuid128_t control =
    BLE_UUID128_INIT(0x01, 0x00, 0x00, 0xd7, 0x2b, 0x7a, 0x01, 0xa3, 0x89, 0x4c,
                     0x3b, 0x8e, 0x01, 0x70, 0x4b, 0x6f);
static const ble_uuid128_t dataUuid =
    BLE_UUID128_INIT(0x01, 0x00, 0x00, 0xd7, 0x2b, 0x7a, 0x01, 0xa3, 0x89, 0x4c,
                     0x3b, 0x8e, 0x02, 0x70, 0x4b, 0x6f);
static uint16_t controlHandle;
static uint8_t ownType;
static std::atomic<uint16_t> connection{BLE_HS_CONN_HANDLE_NONE};
static std::atomic<unsigned> epoch{0};
static std::atomic<bool> synced{false};
static std::atomic<uint64_t> pairUntil{0};
static std::mutex stateLock;
static std::string input, session, uploadId;
struct Message {
  uint16_t conn;
  unsigned generation;
  char *text;
};
static QueueHandle_t work;
void pairingWindow() { pairUntil = nowMs() + 120000; }
bool bleHealthy() { return synced; }
static bool known(uint16_t conn) {
  ble_gap_conn_desc d{};
  if (ble_gap_conn_find(conn, &d))
    return false;
  ble_store_key_sec key{};
  key.peer_addr = d.peer_id_addr;
  ble_store_value_sec value{};
  return ble_store_read_peer_sec(&key, &value) == 0;
}
static int access(uint16_t conn, uint16_t, ble_gatt_access_ctxt *ctx,
                  void *arg) {
  const size_t n = OS_MBUF_PKTLEN(ctx->om);
  if (n > 512)
    return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  uint8_t bytes[512];
  if (os_mbuf_copydata(ctx->om, 0, n, bytes))
    return BLE_ATT_ERR_UNLIKELY;
  if (arg) {
    std::string token, id;
    {
      std::lock_guard<std::mutex> g(stateLock);
      token = session;
      id = uploadId;
    }
    if (!authorized(token) || id.empty() || n <= 4)
      return BLE_ATT_ERR_INSUFFICIENT_AUTHOR;
    uint32_t off = uint32_t(bytes[0]) | (uint32_t(bytes[1]) << 8) |
                   (uint32_t(bytes[2]) << 16) | (uint32_t(bytes[3]) << 24);
    std::string error;
    if (!appendRaster(id, off, bytes + 4, n - 4, error))
      return BLE_ATT_ERR_UNLIKELY;
    return 0;
  }
  std::lock_guard<std::mutex> g(stateLock);
  if (input.size() + n > 8192) {
    input.clear();
    return BLE_ATT_ERR_INVALID_ATTR_VALUE_LEN;
  }
  input.append((char *)bytes, n);
  if (!input.empty() && input.back() == '\n') {
    auto *copy = strdup(input.c_str());
    input.clear();
    if (!copy)
      return BLE_ATT_ERR_INSUFFICIENT_RES;
    Message message{conn, epoch.load(), copy};
    if (xQueueSend(work, &message, 0) != pdPASS) {
      free(copy);
      return BLE_ATT_ERR_INSUFFICIENT_RES;
    }
  }
  return 0;
}
static ble_gatt_chr_def chars[3]{};
static ble_gatt_svc_def services[2]{};
static void advertise();
static int gap(ble_gap_event *event, void *) {
  switch (event->type) {
  case BLE_GAP_EVENT_CONNECT:
    if (event->connect.status) {
      advertise();
      break;
    }
    connection = event->connect.conn_handle;
    epoch++;
    if (nowMs() > pairUntil && !known(connection))
      ble_gap_terminate(connection, BLE_ERR_REM_USER_CONN_TERM);
    else
      ble_gap_security_initiate(connection);
    break;
  case BLE_GAP_EVENT_DISCONNECT: {
    connection = BLE_HS_CONN_HANDLE_NONE;
    epoch++;
    std::string oldUpload;
    {
      std::lock_guard<std::mutex> g(stateLock);
      input.clear();
      session.clear();
      oldUpload = uploadId;
      uploadId.clear();
    }
    abortStaging(oldUpload);
    advertise();
    break;
  }
  case BLE_GAP_EVENT_ADV_COMPLETE:
    advertise();
    break;
  case BLE_GAP_EVENT_REPEAT_PAIRING:
    if (nowMs() > pairUntil)
      return BLE_GAP_REPEAT_PAIRING_IGNORE;
    {
      ble_gap_conn_desc d{};
      if (!ble_gap_conn_find(event->repeat_pairing.conn_handle, &d))
        ble_store_util_delete_peer(&d.peer_id_addr);
    }
    return BLE_GAP_REPEAT_PAIRING_RETRY;
  default:
    break;
  }
  return 0;
}
static void advertise() {
  ble_hs_adv_fields fields{};
  fields.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP;
  fields.uuids128 = const_cast<ble_uuid128_t *>(&service);
  fields.num_uuids128 = 1;
  fields.uuids128_is_complete = 1;
  ble_gap_adv_set_fields(&fields);
  ble_hs_adv_fields scan{};
  auto *name = ble_svc_gap_device_name();
  scan.name = (const uint8_t *)name;
  scan.name_len = strlen(name);
  scan.name_is_complete = 1;
  ble_gap_adv_rsp_set_fields(&scan);
  ble_gap_adv_params params{};
  params.conn_mode = BLE_GAP_CONN_MODE_UND;
  params.disc_mode = BLE_GAP_DISC_MODE_GEN;
  ble_gap_adv_start(ownType, nullptr, BLE_HS_FOREVER, &params, gap, nullptr);
}
static void sync() {
  if (ble_hs_id_infer_auto(0, &ownType) == 0) {
    synced = true;
    advertise();
  }
}
static void host(void *) {
  nimble_port_run();
  nimble_port_freertos_deinit();
}
static void runWork() {
  Message msg{};
  while (xQueueReceive(work, &msg, portMAX_DELAY) == pdTRUE) {
    std::unique_ptr<char, decltype(&free)> text(msg.text, free);
    if (msg.generation != epoch || msg.conn != connection)
      continue;
    auto req = json(cJSON_Parse(text.get()));
    if (!req)
      continue;
    auto path = str(req.get(), "path"), token = str(req.get(), "token");
    auto response = json(dispatch(
        path, cJSON_GetObjectItemCaseSensitive(req.get(), "body"), token));
    if (msg.generation != epoch || msg.conn != connection)
      continue;
    {
      std::lock_guard<std::mutex> g(stateLock);
      if (path == "/api/login" && !str(response.get(), "token").empty())
        session = str(response.get(), "token");
      if (path == "/api/jobs/prepare" &&
          str(response.get(), "state") == "receiving")
        uploadId = str(response.get(), "id");
      if (path == "/api/jobs/commit" && flag(response.get(), "ok"))
        uploadId.clear();
    }
    auto reply = json(cJSON_CreateObject());
    cJSON_AddStringToObject(reply.get(), "id", str(req.get(), "id").c_str());
    cJSON_AddItemToObject(reply.get(), "result", response.release());
    char *raw = cJSON_PrintUnformatted(reply.get());
    if (!raw)
      continue;
    std::string payload = raw;
    free(raw);
    payload += '\n';
    size_t chunk = std::max(20, int(ble_att_mtu(msg.conn)) - 3);
    for (size_t offset = 0;
         offset < payload.size() && msg.generation == epoch;) {
      auto n = std::min(chunk, payload.size() - offset);
      auto *buf = ble_hs_mbuf_from_flat(payload.data() + offset, n);
      if (!buf)
        break;
      if (ble_gatts_notify_custom(msg.conn, controlHandle, buf))
        break;
      offset += n;
      vTaskDelay(pdMS_TO_TICKS(15));
    }
  }
}
static void worker(void *) {
  runWork();
  vTaskDelete(nullptr);
}
void startBle() {
  work = xQueueCreate(4, sizeof(Message));
  ESP_ERROR_CHECK(work ? ESP_OK : ESP_ERR_NO_MEM);
  ESP_ERROR_CHECK(nimble_port_init());
  ble_hs_cfg.sync_cb = sync;
  ble_hs_cfg.reset_cb = [](int) { synced = false; };
  ble_hs_cfg.store_status_cb = ble_store_util_status_rr;
  ble_hs_cfg.sm_io_cap = BLE_HS_IO_NO_INPUT_OUTPUT;
  ble_hs_cfg.sm_bonding = 1;
  ble_hs_cfg.sm_sc = 1;
  ble_hs_cfg.sm_our_key_dist =
      BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
  ble_hs_cfg.sm_their_key_dist =
      BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
  ble_svc_gap_init();
  ble_svc_gatt_init();
  chars[0].uuid = &control.u;
  chars[0].access_cb = access;
  chars[0].flags =
      BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_NOTIFY;
  chars[0].val_handle = &controlHandle;
  chars[1].uuid = &dataUuid.u;
  chars[1].access_cb = access;
  chars[1].arg = (void *)1;
  chars[1].flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC;
  services[0].type = BLE_GATT_SVC_TYPE_PRIMARY;
  services[0].uuid = &service.u;
  services[0].characteristics = chars;
  ESP_ERROR_CHECK(ble_gatts_count_cfg(services));
  ESP_ERROR_CHECK(ble_gatts_add_svcs(services));
  auto name =
      "P700-" + settings().hostname.substr(settings().hostname.size() > 6
                                               ? settings().hostname.size() - 6
                                               : 0);
  ble_svc_gap_device_name_set(name.c_str());
  ble_store_config_init();
  pairingWindow();
  ESP_ERROR_CHECK(
      xTaskCreate(worker, "p700-ble-rpc", 12288, nullptr, 3, nullptr) == pdPASS
          ? ESP_OK
          : ESP_ERR_NO_MEM);
  nimble_port_freertos_init(host);
}
} // namespace device
