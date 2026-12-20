#include "device.hpp"
#include "chain.hpp"
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "jobs.hpp"
#include "nvs.h"
#include "printer_link.hpp"
#include "pt_session.h"
#include "pt_transport_usb_host.h"
#include <atomic>
#include <cmath>
#include <deque>
#include <mutex>
namespace device {
using p700::ChainAction;
using p700::ChainIssue;
using p700::ChainJob;
using p700::ChainReceipt;
using p700::Delivery;
static std::string discardToken;
static p700::ChainLedger chain, savedChain;
static nvs_handle_t chainNvs;
static bool chainStorageFault = false;
static std::mutex jobsLock;
static p700::RasterUpload staging;
struct Job {
  std::string id, state = "queued", error;
  std::vector<uint8_t> data;
  unsigned width = 0, copies = 1, printed = 0;
  pt_media_type_t mediaType = PT_MEDIA_NONE;
  bool cut = true, batch = false, estimated = false, persistent = false;
  std::vector<std::pair<size_t, unsigned>> pages;
};
static Job draft;
static std::deque<std::shared_ptr<Job>> jobs;
static bool maint = false, plite = false, active = false;
static p700::PrinterLink link;
static pt_status_t status{};
static uint32_t emptyPackets = 0;
static uint64_t stageUntil = 0;
static std::atomic<uint64_t> heartbeat{0};
bool printerHealthy() { return nowMs() - heartbeat.load() < 15000; }
cJSON *error(const std::string &s) {
  auto *j = cJSON_CreateObject();
  cJSON_AddBoolToObject(j, "ok", false);
  cJSON_AddStringToObject(j, "error", s.c_str());
  return j;
}
static cJSON *chainError(const char *code, const char *message) {
  auto *j = error(message);
  cJSON_AddStringToObject(j, "error_code", code);
  return j;
}
static const char *issueName(ChainIssue reason) {
  switch (reason) {
  case ChainIssue::Restart: return "esp_restarted";
  case ChainIssue::UsbLost: return "usb_disconnected";
  case ChainIssue::TapeChanged: return "tape_changed";
  case ChainIssue::StatusLost: return "printer_status_lost";
  case ChainIssue::PrinterError: return "printer_error";
  case ChainIssue::ChainLost: return "chain_position_unknown";
  case ChainIssue::Storage: return "chain_storage_error";
  case ChainIssue::None: return "";
  }
  return "chain_position_unknown";
}
static const char *actionName(ChainAction action) {
  switch (action) {
  case ChainAction::Print: return "chain_print";
  case ChainAction::Flush: return "flush";
  case ChainAction::Recover: return "recover";
  }
  return "";
}
static cJSON *chainJson(const ChainReceipt &r) {
  static const char *const states[] = {
      "queued", "printing", "done", "sent", "error", "cancelled"};
  static const char *const delivery[] = {
      "none", "pending", "released", "unknown", "unverified"};
  auto *v = cJSON_CreateObject();
  cJSON_AddBoolToObject(v, "ok", true);
  cJSON_AddStringToObject(v, "id", r.id);
  cJSON_AddStringToObject(v, "operation", actionName(r.action));
  cJSON_AddStringToObject(v, "state", states[unsigned(r.state)]);
  cJSON_AddStringToObject(v, "delivery", delivery[unsigned(r.delivery)]);
  cJSON_AddNumberToObject(v, "printed", r.printed ? 1 : 0);
  cJSON_AddNumberToObject(v, "copies", r.action == ChainAction::Print ? 1 : 0);
  cJSON_AddBoolToObject(v, "estimated", r.state == ChainJob::Sent);
  cJSON_AddBoolToObject(v, "delivery_estimated", r.deliveryEstimated);
  cJSON_AddStringToObject(v, "released_job_id", r.previous);
  cJSON_AddStringToObject(v, "error_code", issueName(r.issue));
  cJSON_AddStringToObject(v, "error", r.issue == ChainIssue::None
                                         ? "" : "Druckkette am Gerät prüfen");
  if (r.printerError)
    cJSON_AddNumberToObject(v, "printer_error", r.printerError);
  return v;
}
static bool saveChain() {
  discardToken.clear(); // A dialog must never discard a newer chain.
  if (!chainStorageFault &&
      nvs_set_blob(chainNvs, "ledger", &chain, sizeof chain) == ESP_OK &&
      nvs_commit(chainNvs) == ESP_OK) {
    savedChain = chain;
    return true;
  }
  chainStorageFault = true;
  chain = savedChain;
  chain.losePosition(ChainIssue::Storage);
  return false;
}
static void loadChain() {
  if (nvs_open("p700-chain", NVS_READWRITE, &chainNvs) != ESP_OK) {
    chainStorageFault = true;
    return;
  }
  size_t size = sizeof chain;
  auto result = nvs_get_blob(chainNvs, "ledger", &chain, &size);
  if (result == ESP_ERR_NVS_NOT_FOUND) {
    esp_fill_random(&chain.epoch, sizeof chain.epoch);
    saveChain();
    return;
  }
  if (result != ESP_OK || size != sizeof chain || chain.format != 1 ||
      chain.count > chain.receipts.size()) {
    chain.count = 0;
    chain.epoch = 0;
    chain.issue = ChainIssue::Storage;
    chainStorageFault = true;
    return;
  }
  savedChain = chain;
  if (chain.reserved()) {
    chain.restore();
    saveChain();
  }
}
static cJSON *jobJson(const Job &j) {
  if (j.persistent)
    if (auto *r = chain.find(j.id))
      return chainJson(*r);
  auto *v = cJSON_CreateObject();
  cJSON_AddBoolToObject(v, "ok", true);
  cJSON_AddStringToObject(v, "id", j.id.c_str());
  cJSON_AddStringToObject(v, "state", j.state.c_str());
  cJSON_AddStringToObject(v, "error", j.error.c_str());
  cJSON_AddNumberToObject(v, "printed", j.printed);
  cJSON_AddNumberToObject(v, "copies", j.copies);
  cJSON_AddBoolToObject(v, "estimated", j.estimated);
  return v;
}
bool beginMaintenance() {
  std::lock_guard<std::mutex> g(jobsLock);
  if (maint || active || !staging.id.empty() || networkChanging() ||
      chain.reserved() || chainStorageFault)
    return false;
  for (auto &j : jobs)
    if (j->state == "queued")
      return false;
  maint = true;
  return true;
}
void endMaintenance() {
  std::lock_guard<std::mutex> g(jobsLock);
  maint = false;
}
bool maintenance() {
  std::lock_guard<std::mutex> g(jobsLock);
  return maint;
}
bool appendRaster(const std::string &id, uint32_t offset, const uint8_t *p,
                  size_t n, std::string &e) {
  std::lock_guard<std::mutex> g(jobsLock);
  if (maint || nowMs() > stageUntil || !staging.append(id, offset, p, n)) {
    e = "Upload abgelaufen, falsche Reihenfolge oder Größe";
    return false;
  }
  stageUntil = nowMs() + 60000;
  return true;
}
void abortStaging(const std::string &id) {
  std::lock_guard<std::mutex> g(jobsLock);
  if (staging.id == id)
    staging.clear();
}
void jobsTick() {
  std::lock_guard<std::mutex> g(jobsLock);
  if (!staging.id.empty() && nowMs() > stageUntil)
    staging.clear();
}
cJSON *printerStatus() {
  std::lock_guard<std::mutex> g(jobsLock);
  auto *j = cJSON_CreateObject();
  cJSON_AddBoolToObject(j, "connected", link.connected);
  cJSON_AddBoolToObject(j, "ready", link.ready(nowMs()));
  cJSON_AddBoolToObject(j, "plite", plite);
  cJSON_AddBoolToObject(j, "printing", active);
  cJSON_AddBoolToObject(j, "maintenance", maint);
  cJSON_AddNumberToObject(j, "width", status.media_width_mm);
  cJSON_AddNumberToObject(j, "media_type", status.media_type);
  cJSON_AddNumberToObject(j, "error1", status.error1);
  cJSON_AddNumberToObject(j, "error2", status.error2);
  cJSON_AddNumberToObject(j, "status_error", link.lastError);
  cJSON_AddNumberToObject(j, "status_age_ms",
                         link.hasStatus ? double(nowMs() - link.lastStatusMs) : -1);
  cJSON_AddNumberToObject(j, "status_timeouts", link.timeouts);
  cJSON_AddNumberToObject(j, "status_failures", link.failures);
  cJSON_AddNumberToObject(j, "usb_connections", link.connections);
  cJSON_AddNumberToObject(j, "usb_disconnects", link.disconnects);
  cJSON_AddNumberToObject(j, "usb_empty_packets", emptyPackets);
  auto *c = cJSON_AddObjectToObject(j, "chain");
  cJSON_AddBoolToObject(c, "supported", true);
  cJSON_AddStringToObject(c, "epoch", chain.epochId().c_str());
  const auto issue = chainStorageFault ? ChainIssue::Storage : chain.issue;
  cJSON_AddStringToObject(c, "state", issue != ChainIssue::None ? "unknown" :
                         chain.pending() ? "open" : chain.reserved() ? "reserved" : "idle");
  cJSON_AddStringToObject(c, "reason", issueName(issue));
  cJSON_AddBoolToObject(c, "blocks_immediate", chain.reserved() || chainStorageFault);
  auto *pending = cJSON_AddArrayToObject(c, "pending");
  for (unsigned i = 0; i < chain.count; ++i) {
    const auto &r = chain.receipts[i];
    if (r.delivery == Delivery::Pending || r.delivery == Delivery::Unknown)
      cJSON_AddItemToArray(pending, chainJson(r));
  }
  auto *a = cJSON_AddArrayToObject(j, "jobs");
  for (auto &v : jobs)
    if (!v->persistent || chain.find(v->id))
      cJSON_AddItemToArray(a, jobJson(*v));
  return j;
}
static bool canRecover() {
  return link.ready(nowMs()) && link.lastError == PT_OK && !status.error1 &&
         !status.error2 && status.status_type == PT_STATUS_REPLY &&
         status.phase_type == PT_PHASE_EDITING && status.model == PT_MODEL_P700;
}

static cJSON *jobRpcLocked(const std::string &path, const cJSON *b) {
  const auto id = str(b, "id");
  if (path == "/api/jobs/status") {
    if (auto *r = chain.find(id))
      return chainJson(*r);
    for (const auto &j : jobs)
      if (!j->persistent && j->id == id)
        return jobJson(*j);
    return error("Auftrag nicht gefunden");
  }
  if (path == "/api/jobs/prepare") {
    if (chain.find(id))
      return chainError("id_conflict", "ID gehört zu einem Kettenauftrag.");
    for (auto &j : jobs)
      if (j->id == id)
        return j->persistent
                   ? chainError("id_conflict", "ID gehört zu einem Kettenauftrag.")
                   : jobJson(*j);
    if (chainStorageFault)
      return chainError("chain_storage_error", "Fehler im Kettenspeicher. Freigabe gesperrt.");
    const bool discard = flag(b, "confirm_band_cleared");
    if (discard && (discardToken.empty() || str(b, "discard_token") != discardToken))
      return chainError("chain_changed", "Druckkette geändert. Band erneut prüfen.");
    if (chain.reserved()) {
      for (unsigned i = 0; i < chain.count; ++i) {
        const auto state = chain.receipts[i].state;
        if (state == ChainJob::Queued || state == ChainJob::Printing)
          return chainError("chain_open", "Kettenauftrag läuft noch. Bitte abwarten.");
      }
      if (!discard) {
        auto *blocked = chain.issue != ChainIssue::None
            ? chainError("chain_position_unknown", "Die Bandposition ist unklar.")
            : chainError("chain_open", "Das letzte Kettenetikett steckt noch im Drucker.");
        if (discardToken.empty())
          discardToken = randomHex(16);
        cJSON_AddStringToObject(blocked, "discard_token", discardToken.c_str());
        return blocked;
      }
      if (!canRecover())
        return chainError("printer_not_ready", "Druckerstatus und Kassette prüfen.");
    }
    if (maint)
      return error("Update aktiv");
    if (!link.ready(nowMs()))
      return error(plite ? "Editor Lite am Drucker ausschalten"
                         : link.connected ? "USB verbunden, Druckerstatus noch nicht verfügbar"
                                          : "Drucker nicht verbunden");
    const bool batch = num(b, "batch_version") == 1;
    const auto media = status.media_type;
    if (media != PT_MEDIA_LAMINATED && media != PT_MEDIA_NON_LAMINATED &&
        media != PT_MEDIA_HEATSHRINK_2_1)
      return error("Kassettentyp nicht unterstützt. TZe-/HSe-Band prüfen.");
    if (num(b, "media_type", media) != double(media))
      return error("Kassette wurde gewechselt. Vorschau aktualisieren.");
    const bool hse = media == PT_MEDIA_HEATSHRINK_2_1 || str(b, "material") == "hse";
    const size_t maxRows = (hse ? 3543 : 7086) - 28;
    const double bytes = num(b, "bytes"), width = num(b, "width"),
                 copies = num(b, "copies", 1), crc = num(b, "crc32", -1);
    pt_tape_geometry_t geom{};
    if (!std::isfinite(bytes) || bytes < 16 ||
        bytes > (batch ? p700::MaxBatch : p700::MaxRaster) ||
        bytes != size_t(bytes) || !std::isfinite(copies) || copies < 1 ||
        copies > 20 || copies != unsigned(copies) || !std::isfinite(width) ||
        width < 4 || width > 24 || width != unsigned(width) ||
        pt_tape_geometry_tze(width, &geom) != PT_OK || !std::isfinite(crc) ||
        crc < 0 || crc > UINT32_MAX || crc != uint32_t(crc))
      return error("Ungültige Druckparameter");
    std::vector<std::pair<size_t, unsigned>> pages;
    unsigned labels = 0;
    size_t total = 0;
    if (batch) {
      const auto *list = cJSON_GetObjectItemCaseSensitive(b, "pages");
      if (!cJSON_IsArray(list) || cJSON_GetArraySize(list) < 1 ||
          cJSON_GetArraySize(list) > 100 || copies != 1)
        return error("Ungültiger Stapel");
      const cJSON *page = nullptr;
      cJSON_ArrayForEach(page, list) {
        const double n = num(page, "bytes"), count = num(page, "labels");
        if (!std::isfinite(n) || n < 16 || n > maxRows * 16 ||
            n != size_t(n) || size_t(n) % 16 || !std::isfinite(count) ||
            count < 1 || count > 100 || count != unsigned(count))
          return error("Ungültige Stapelseite");
        pages.emplace_back(size_t(n), unsigned(count));
        total += size_t(n);
        labels += unsigned(count);
      }
      if (total != size_t(bytes) || labels > 100)
        return error("Stapelgröße stimmt nicht");
    }
    size_t retained = 0;
    for (const auto &j : jobs)
      retained += j->data.size();
    if (retained + size_t(bytes) > p700::MaxBatch)
      return error("Druckspeicher belegt. Aktuellen Stapel abwarten.");
    if (!batch && bytes > maxRows * 16)
      return error("Etikett für das eingelegte Material zu lang.");
    if (width != status.media_width_mm)
      return error("Bandbreite stimmt nicht. Kassette prüfen.");
    unsigned pending = 0;
    for (auto &j : jobs)
      if (j->state == "queued" || j->state == "printing")
        pending++;
    if (pending >= 4)
      return error("Druckwarteschlange voll");
    if (!staging.begin(id, bytes, crc,
                       batch ? p700::MaxBatch : p700::MaxRaster))
      return error("Ein Upload läuft bereits oder Auftrags-ID ist ungültig");
    // Reserve the upload under jobsLock before releasing the chain. No other
    // client can insert a chain job between confirmation and this upload.
    if (discard) {
      if (auto *tail = chain.pending())
        tail->delivery = Delivery::Unverified;
      chain.recover();
      if (!saveChain()) {
        staging.clear();
        return chainError("chain_storage_error", "Freigabe konnte nicht gespeichert werden.");
      }
    }
    draft = Job{};
    draft.id = id;
    draft.width = width;
    draft.mediaType = media;
    draft.copies = batch ? labels : copies;
    draft.cut = batch || flag(b, "cut");
    draft.batch = batch;
    draft.pages = std::move(pages);
    stageUntil = nowMs() + 60000;
    auto *j = jobJson(draft);
    cJSON_ReplaceItemInObject(j, "state", cJSON_CreateString("receiving"));
    return j;
  }
  if (path == "/api/jobs/commit") {
    if (chain.find(id))
      return chainError("id_conflict", "ID gehört zu einem Kettenauftrag.");
    for (auto &j : jobs)
      if (j->id == id)
        return j->persistent
                   ? chainError("id_conflict", "ID gehört zu einem Kettenauftrag.")
                   : jobJson(*j);
    if (staging.id != id || nowMs() > stageUntil || !staging.complete())
      return error("Druckbild unvollständig oder Prüfsumme falsch");
    if (chain.reserved() || chainStorageFault)
      return chainError("chain_open", "Druckkette zuerst klären oder ausgeben.");
    auto j = std::make_shared<Job>(draft);
    j->data = std::move(staging.data);
    staging.clear();
    while (jobs.size() >= 32 && jobs.front()->state != "queued" &&
           jobs.front()->state != "printing")
      jobs.pop_front();
    jobs.push_back(j);
    return jobJson(*j);
  }
  if (path == "/api/jobs/cancel") {
    if (auto *r = chain.find(id)) {
      if (r->state == ChainJob::Printing)
        return chainError("job_running", "Auftrag läuft bereits.");
      if (r->state == ChainJob::Queued) {
        r->state = ChainJob::Cancelled;
        if (!saveChain())
          return chainError("chain_storage_error", "Kettenbeleg konnte nicht gespeichert werden.");
        for (auto &j : jobs)
          if (j->id == id) {
            j->state = "cancelled";
            std::vector<uint8_t>().swap(j->data);
          }
      }
      return chainJson(*r);
    }
    if (staging.id == id) {
      staging.clear();
      auto *j = cJSON_CreateObject();
      cJSON_AddBoolToObject(j, "ok", true);
      return j;
    }
    for (auto &j : jobs)
      if (!j->persistent && j->id == id) {
        if (j->state == "printing")
          return error("Druck läuft bereits; nicht sicher abbrechbar");
        if (j->state == "queued") {
          j->state = "cancelled";
          std::vector<uint8_t>().swap(j->data);
        }
        return jobJson(*j);
      }
  }
  return error("Auftrag nicht gefunden");
}
cJSON *jobRpc(const std::string &path, const cJSON *b) {
  std::lock_guard<std::mutex> g(jobsLock);
  return jobRpcLocked(path, b);
}

static cJSON *admitChain(const cJSON *args, ChainAction action,
                        std::vector<uint8_t> raster) {
  const auto id = str(args, "id");
  if (auto *r = chain.find(id))
    return r->action == action
               ? chainJson(*r)
               : chainError("id_conflict", "ID gehört zu einem anderen Auftragstyp.");
  for (const auto &job : jobs)
    if (job->id == id)
      return chainError("id_conflict", "ID gehört zu einem anderen Auftragstyp.");
  if (chainStorageFault)
    return chainError("chain_storage_error", "Dauerhafter Kettenbeleg nicht verfügbar.");
  if (str(args, "chain_epoch") != chain.epochId())
    return chainError("chain_epoch_expired", "Kettenepoch abgelaufen. Aktuellen Status prüfen.");
  if (maint || !staging.id.empty())
    return chainError("printer_busy", "Update oder Raster-Upload läuft.");
  if (action == ChainAction::Recover) {
    if (chain.issue == ChainIssue::None)
      return chainError("chain_not_unknown", "Keine unbekannte Bandposition.");
    if (!canRecover())
      return chainError("printer_not_ready", "Druckerstatus und Kassette prüfen.");
    chain.recover();
    auto &receipt = chain.append(id, action);
    receipt.state = ChainJob::Done;
    if (!saveChain())
      return chainError("chain_storage_error", "Wiederaufnahme konnte nicht gespeichert werden.");
    return chainJson(receipt);
  }
  if (chain.issue != ChainIssue::None)
    return chainError("chain_position_unknown", "Bandposition vor dem Weiterdrucken klären.");
  if (action == ChainAction::Print) {
    const auto media = status.media_type;
    const auto width = status.media_width_mm;
    const bool hse = media == PT_MEDIA_HEATSHRINK_2_1;
    const size_t maxRows = (hse ? 3543 : 7086) - 28;
    pt_tape_geometry_t geometry{};
    if (num(args, "copies", 1) != 1 || status.model != PT_MODEL_P700 ||
        num(args, "width") != width || num(args, "media_type") != double(media) ||
        (media != PT_MEDIA_LAMINATED && media != PT_MEDIA_NON_LAMINATED && !hse) ||
        width > 24 || (hse && width == 4) ||
        pt_tape_geometry_tze(width, &geometry) != PT_OK ||
        raster.size() % 16 || raster.size() < (174 - 28) * 16 ||
        raster.size() > maxRows * 16)
      return chainError("chain_label_unsupported",
                        "Kettendruck benötigt ein einzelnes passendes TZe- oder HSe-Etikett.");
  }

  unsigned queued = 0;
  for (const auto &job : jobs) {
    if (job->state == "queued" || job->state == "printing") {
      if (!job->persistent)
        return chainError("printer_busy", "Vorherige Standarddruckaufträge abwarten.");
      ++queued;
    }
  }
  if (queued >= 4)
    return chainError("queue_full", "Druckwarteschlange voll.");
  const bool noMotion = action == ChainAction::Flush && !chain.reserved();
  if (!noMotion && (!link.ready(nowMs()) || status.error1 || status.error2))
    return chainError("printer_not_ready", "Druckerstatus und Kassette prüfen.");
  auto &receipt = chain.append(id, action);
  if (noMotion)
    receipt.state = ChainJob::Done;
  if (!saveChain())
    return chainError("chain_storage_error", "Auftrag konnte nicht dauerhaft gespeichert werden.");
  if (!noMotion) {
    auto job = std::make_shared<Job>();
    job->id = id;
    job->persistent = true;
    job->width = status.media_width_mm;
    job->mediaType = status.media_type;
    job->data = std::move(raster);
    while (jobs.size() >= 32 && jobs.front()->state != "queued" &&
           jobs.front()->state != "printing")
      jobs.pop_front();
    jobs.push_back(std::move(job));
  }
  return chainJson(receipt);
}

cJSON *submitChainControl(const cJSON *args, bool recover) {
  std::lock_guard<std::mutex> g(jobsLock);
  return admitChain(args, recover ? ChainAction::Recover : ChainAction::Flush, {});
}

cJSON *flushChainFromButton() {
  std::lock_guard<std::mutex> g(jobsLock);
  if (!chainStorageFault && chain.issue == ChainIssue::None) {
    if (!chain.reserved()) {
      auto *result = cJSON_CreateObject();
      cJSON_AddBoolToObject(result, "ok", true);
      cJSON_AddStringToObject(result, "state", "idle");
      return result; // No tape movement or NVS write for an empty chain.
    }
    // Repeated presses share the trailing flush until another label is queued.
    for (auto it = jobs.rbegin(); it != jobs.rend(); ++it) {
      const auto &job = **it;
      if (job.state != "queued" && job.state != "printing")
        continue;
      if (auto *receipt = chain.find(job.id))
        if (receipt->action == ChainAction::Flush)
          return chainJson(*receipt);
      break;
    }
  }
  auto args = json(cJSON_CreateObject());
  cJSON_AddStringToObject(args.get(), "id", ("boot-flush-" + randomHex(12)).c_str());
  cJSON_AddStringToObject(args.get(), "chain_epoch", chain.epochId().c_str());
  return admitChain(args.get(), ChainAction::Flush, {});
}

cJSON *submitLabel(cJSON *meta, std::vector<uint8_t> raster) {
  std::lock_guard<std::mutex> g(jobsLock);
  if (str(meta, "cut_mode") == "chain")
    return admitChain(meta, ChainAction::Print, std::move(raster));
  cJSON_AddNumberToObject(meta, "bytes", raster.size());
  cJSON_AddNumberToObject(meta, "crc32", p700::crc32(raster.data(), raster.size()));
  cJSON_AddBoolToObject(meta, "cut", true);
  auto receipt = json(jobRpcLocked("/api/jobs/prepare", meta));
  if (str(receipt.get(), "state") != "receiving") return receipt.release();
  staging.data = std::move(raster);
  auto *result = jobRpcLocked("/api/jobs/commit", meta);
  staging.clear();
  return result;
}

static void syncChainJobs() {
  for (auto &job : jobs) {
    if (!job->persistent || (job->state != "queued" && job->state != "printing"))
      continue;
    const auto *receipt = chain.find(job->id);
    if (!receipt || receipt->state == ChainJob::Error) {
      job->state = "error";
      std::vector<uint8_t>().swap(job->data);
    }
  }
}

static void forgetChainPosition(ChainIssue issue) {
  link.hasStatus = false;
  chain.losePosition(issue);
  saveChain();
  syncChainJobs();
}

static ChainIssue chainFailure(pt_err_t e) {
  switch (e) {
  case PT_ERR_MEDIA_MISMATCH:
  case PT_ERR_NO_MEDIA:
  case PT_ERR_COVER_OPEN:
  case PT_ERR_REPLACE_MEDIA:
    return ChainIssue::TapeChanged;
  case PT_ERR_TIMEOUT:
  case PT_ERR_TRANSPORT:
    return ChainIssue::StatusLost;
  case PT_OK:
    return ChainIssue::None;
  default:
    return ChainIssue::PrinterError;
  }
}

static void checkOpenTape(pt_session_options_t &opts, const pt_status_t &tape) {
  opts.preserve_tape = true;
  opts.expected_width = tape.media_width_mm;
  opts.expected_media_type = tape.media_type;
  opts.match_tape_colors = true;
  opts.tape_color = tape.tape_color_id;
  opts.text_color = tape.text_color_id;
}

static void printerTask(void *) {
  pt_transport_usb_host_t *usb = nullptr;
  uint64_t pollAt = 0;
  while (true) {
    heartbeat = nowMs();
    if (usb && !pt_transport_usb_host_alive(usb)) {
      pt_transport_usb_host_close(usb);
      usb = nullptr;
      std::lock_guard<std::mutex> g(jobsLock);
      link.observeUsb(false);
      if (chain.pending())
        forgetChainPosition(ChainIssue::UsbLost);
      status = {};
    }
    if (!usb) {
      usb = pt_transport_usb_host_open(1000);
      std::lock_guard<std::mutex> g(jobsLock);
      link.observeUsb(usb != nullptr);
      if (usb) {
        status = {};
        pollAt = 0;
      }
      plite = pt_transport_usb_host_plite_seen();
    }
    if (usb) {
      auto transport = pt_transport_usb_host_transport(usb);
      if (nowMs() >= pollAt) {
        pt_status_t st{};
        pt_session_options_t opts;
        pt_session_options_default(&opts);
        opts.on_status = [](const pt_status_t *, void *) { heartbeat = nowMs(); };
        {
          std::lock_guard<std::mutex> g(jobsLock);
          if (chain.pending())
            checkOpenTape(opts, status);
        }
        auto e = pt_session_query_status(&transport, &st, &opts);
        std::lock_guard<std::mutex> g(jobsLock);
        emptyPackets = pt_transport_usb_host_empty_packets(usb);
        link.observeStatus(e, nowMs());
        link.observeUsb(pt_transport_usb_host_alive(usb));
        if (chain.pending()) {
          const auto issue = !link.connected ? ChainIssue::UsbLost :
              e == PT_OK && st.phase_type != PT_PHASE_EDITING
                  ? ChainIssue::StatusLost : chainFailure(e);
          if (issue != ChainIssue::None)
            forgetChainPosition(issue);
        }
        if (e == PT_OK && link.connected)
          status = st;
        if (!link.connected)
          status = {};
        pollAt = nowMs() + 2000;
      }
      std::shared_ptr<Job> job;
      bool chainOpen = false;
      auto action = ChainAction::Print;
      pt_status_t tape{};
      {
        std::lock_guard<std::mutex> g(jobsLock);
        syncChainJobs();
        if (link.ready(nowMs()) && !maint)
          for (auto &j : jobs)
            if (j->state == "queued") {
              if (j->persistent) {
                auto *receipt = chain.find(j->id);
                if (!receipt || chainStorageFault || chain.issue != ChainIssue::None)
                  break;
                action = receipt->action;
                chainOpen = chain.pending() != nullptr;
                tape = status;
                if (action == ChainAction::Flush && !chainOpen) {
                  receipt->state = ChainJob::Done;
                  j->state = saveChain() ? "done" : "error";
                  break;
                }
                receipt->state = ChainJob::Printing;
                if (!saveChain()) {
                  syncChainJobs();
                  break;
                }
              }
              job = j;
              active = true;
              j->state = "printing";
              break;
            }
      }
      if (job) {
        pt_session_options_t opts;
        pt_session_options_default(&opts);
        opts.auto_cut = job->cut;
        opts.expected_media_type = job->mediaType;
        opts.expected_width = job->width;
        opts.no_chain_print = true;
        opts.on_status = [](const pt_status_t *, void *) {
          heartbeat = nowMs();
        };
        opts.on_event_user = job.get();
        opts.on_event = [](const char *event, void *data) {
          heartbeat = nowMs();
          if (std::string(event) == "estimated print time elapsed") {
            std::lock_guard<std::mutex> g(jobsLock);
            static_cast<Job *>(data)->estimated = true;
          }
        };
        pt_err_t e = PT_OK;
        size_t offset = 0;
        const unsigned count = job->batch ? job->pages.size() : job->copies;
        if (job->persistent) {
          if (chainOpen)
            checkOpenTape(opts, tape);
          opts.recover_always_on = false;
          opts.no_chain_print = false;
          e = action == ChainAction::Flush
                  ? pt_session_flush_chain(&transport, job->width, &opts)
                  : pt_session_print_raster(&transport, job->data.data(),
                                            job->data.size() / 16, job->width,
                                            &opts);
        } else {
          for (unsigned i = 0; i < count; i++) {
            heartbeat = nowMs();
            const size_t bytes =
                job->batch ? job->pages[i].first : job->data.size();
            opts.continuation = i > 0;
            opts.last_page = i + 1 == count;
            // Brother SDM: FF separates pages with feed/cut enabled.
            // Ctrl-Z finishes the final page.
            e = pt_session_print_raster(&transport, job->data.data() + offset,
                                        bytes / 16, job->width, &opts);
            if (e != PT_OK)
              break;
            if (job->batch)
              offset += bytes;
            std::lock_guard<std::mutex> g(jobsLock);
            job->printed += job->batch ? job->pages[i].second : 1;
          }
        }
        {
          std::lock_guard<std::mutex> g(jobsLock);
          if (job->persistent) {
            auto &receipt = *chain.find(job->id);
            const bool attached = pt_transport_usb_host_alive(usb);
            if (e == PT_OK && attached) {
              chain.complete(receipt, job->estimated);
              if (!saveChain())
                e = PT_ERR_TRANSPORT;
            } else {
              receipt.printerError = e;
              forgetChainPosition(attached ? chainFailure(e) : ChainIssue::UsbLost);
              if (e == PT_OK)
                e = PT_ERR_TRANSPORT;
            }
          }
          job->state =
              e == PT_OK ? (job->estimated ? "sent" : "done") : "error";
          if (e != PT_OK)
            job->error = "Druckerfehler " + std::to_string(e) +
                         "; Ausgabe prüfen, nicht automatisch wiederholen";
          std::vector<uint8_t>().swap(job->data);
          active = false;
        }
      }
    }
    vTaskDelay(pdMS_TO_TICKS(250));
  }
}
void startPrinter() {
  loadChain();
  ESP_ERROR_CHECK(xTaskCreate(printerTask, "p700-printer", 8192, nullptr, 4,
                              nullptr) == pdPASS
                      ? ESP_OK
                      : ESP_ERR_NO_MEM);
}
} // namespace device
