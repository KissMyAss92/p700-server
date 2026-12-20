#include "mcp.hpp"
#include "label.hpp"
#include "print_api.hpp"
#include "pt_protocol.h"
#include <cmath>
#include <cstring>

namespace device {
namespace {
const char *const Versions[] = {"2025-11-25", "2025-06-18", "2025-03-26"};
const char *const Id =
    R"({"type":"string","pattern":"^[a-z0-9-]{8,64}$","description":"Stable job ID. Reuse on retry."})";
const char *const Epoch =
    R"({"type":"string","pattern":"^[a-f0-9]{16}$","description":"Epoch from p700_status.chain.epoch. Preserve it with the ID on retry."})";
struct Tool {
  const char *name, *description;
};
const Tool Tools[] = {
    {"p700_status", "USB connection, cassette width (code 4 = 3.5 mm), printer "
                    "and job states."},
    {"p700_print_text",
     "Print one or two lines of Latin-1 text, a QR or Data Matrix ECC 200 "
     "code, optionally alongside text. Omit dimensions for automatic sizing. "
     "Return a job receipt. Reuse the same id after an uncertain response."},
    {"p700_job_status",
     "Read one job receipt. done is confirmed, sent is estimated."},
    {"p700_cancel_job", "Cancel a waiting print job by id."},
    {"p700_flush", "Feed and cut the last label of an open chain. Check "
                   "p700_status.chain.supported. Reuse the original id and epoch on retry."},
    {"p700_recover_chain", "Acknowledge an unknown position after physically "
                           "clearing the tape. Does not move or cut tape."},
};
const cJSON *get(const cJSON *o, const char *key) {
  return cJSON_GetObjectItemCaseSensitive(o, key);
}

cJSON *toolList() {
  auto *result = cJSON_CreateObject();
  auto *array = cJSON_AddArrayToObject(result, "tools");
  for (const auto &tool : Tools) {
    auto *spec = cJSON_CreateObject();
    cJSON_AddItemToArray(array, spec);
    cJSON_AddStringToObject(spec, "name", tool.name);
    cJSON_AddStringToObject(spec, "description", tool.description);
    auto *schema = cJSON_AddObjectToObject(spec, "inputSchema");
    cJSON_AddStringToObject(schema, "type", "object");
    cJSON_AddBoolToObject(schema, "additionalProperties", false);
    auto *props = cJSON_AddObjectToObject(schema, "properties");
    if (!strcmp(tool.name, "p700_status"))
      continue;
    cJSON_AddItemToObject(props, "id", cJSON_Parse(Id));
    auto *required = cJSON_AddArrayToObject(schema, "required");
    cJSON_AddItemToArray(required, cJSON_CreateString("id"));
    if (!strcmp(tool.name, "p700_flush") || !strcmp(tool.name, "p700_recover_chain")) {
      cJSON_AddItemToObject(props, "chain_epoch", cJSON_Parse(Epoch));
      cJSON_AddItemToArray(required, cJSON_CreateString("chain_epoch"));
      if (!strcmp(tool.name, "p700_recover_chain")) {
        cJSON_AddItemToObject(props, "confirm_band_cleared",
                              cJSON_Parse(R"({"type":"boolean","const":true})"));
        cJSON_AddItemToArray(required, cJSON_CreateString("confirm_band_cleared"));
      }
    }
    if (strcmp(tool.name, "p700_print_text"))
      continue;
    cJSON_AddItemToObject(props, "chain_epoch", cJSON_Parse(Epoch));
    for (
        auto field :
        {std::pair{
             "text",
             R"({"type":"string","maxLength":512,"description":"One or two lines, printable Latin-1. Provide text, qr or data_matrix."})"},
         {"qr",
          R"({"type":"string","maxLength":512,"description":"QR payload, printed beside optional text. At least 12 mm tape."})"},
         {"data_matrix",
          R"({"type":"string","maxLength":512,"description":"Compact ECC 200 payload. Alternative to qr. Square or rectangular to fit tape."})"},
         {"text_size_mm",
          R"({"type":"number","minimum":1.7,"maximum":18,"description":"Height of a text line in mm, including ascenders and descenders."})"},
         {"length_mm",
          R"({"type":"number","minimum":24.5,"maximum":1000,"description":"Finished label length including cutter margins. HSe max 500 mm."})"},
         {"copies",
          R"({"type":"integer","minimum":1,"maximum":20,"default":1})"},
         {"cut_mode",
          R"({"type":"string","enum":["immediate","chain"],"default":"immediate","description":"Chain requires chain_epoch and one label on any supported TZe or HSe tape."})"}})
      cJSON_AddItemToObject(props, field.first, cJSON_Parse(field.second));
  }
  return result;
}

cJSON *call(const std::string &name, const cJSON *args) {
  const bool print = name == "p700_print_text";
  const bool flush = name == "p700_flush", recover = name == "p700_recover_chain";
  const auto mode = str(args, "cut_mode");
  const bool chain = print && mode == "chain";
  const auto epoch = str(args, "chain_epoch");
  const auto id = str(args, "id");
  for (auto *item = args ? args->child : nullptr; item; item = item->next) {
    const std::string key(item->string);
    if (key == "id" && name != "p700_status")
      continue;
    if (key == "chain_epoch" && (chain || flush || recover) &&
        cJSON_IsString(item))
      continue;
    if (key == "cut_mode" && print && (mode == "immediate" || chain) &&
        cJSON_IsString(item))
      continue;
    if (key == "confirm_band_cleared" && recover && cJSON_IsTrue(item))
      continue;
    if (print && (key == "text" || key == "qr" || key == "data_matrix") &&
        cJSON_IsString(item))
      continue;
    if (print &&
        (key == "text_size_mm" || key == "length_mm" || key == "copies") &&
        cJSON_IsNumber(item) && std::isfinite(item->valuedouble) &&
        item->valuedouble > 0)
      continue;
    return error("Unbekannter oder ungültiger Parameter: " + key);
  }
  if (name == "p700_status")
    return printerStatus();
  if (id.size() < 8 || id.size() > 64 ||
      id.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-") !=
          std::string::npos)
    return error(
        "Auftrags-ID: 8–64 Kleinbuchstaben, Ziffern oder Bindestriche.");
  if (name == "p700_cancel_job")
    return jobRpc("/api/jobs/cancel", args);
  if ((chain || flush || recover) &&
      (epoch.size() != 16 || epoch.find_first_not_of("0123456789abcdef") !=
                                 std::string::npos))
    return error("chain_epoch aus p700_status übernehmen.");
  if (recover && !flag(args, "confirm_band_cleared"))
    return error("Bandposition am Gerät klären und confirm_band_cleared bestätigen.");
  if (flush || recover)
    return submitChainControl(args, recover);
  auto receipt = json(jobRpc("/api/jobs/status", args));
  if (!print)
    return receipt.release();
  if (flag(receipt.get(), "ok")) {
    const auto action = str(receipt.get(), "operation");
    if (action == (chain ? "chain_print" : ""))
      return receipt.release();
    auto *conflict = error("ID gehört zu einem anderen Auftragstyp.");
    cJSON_AddStringToObject(conflict, "error_code", "id_conflict");
    return conflict;
  }
  const auto copies = num(args, "copies", 1);
  if (copies > 20 || copies != std::floor(copies))
    return error("1–20 ganze Kopien angeben.");
  auto status = json(printerStatus());
  if (!flag(status.get(), "ready"))
    return error("Drucker nicht bereit. p700_status abfragen.");
  const auto width = unsigned(num(status.get(), "width")),
             media = unsigned(num(status.get(), "media_type"));
  p700::Label label{str(args, "text"), str(args, "qr"),
                    str(args, "data_matrix"), num(args, "text_size_mm"),
                    num(args, "length_mm")};
  std::vector<uint8_t> raster;
  const auto problem =
      p700::renderLabel(label, width, media == PT_MEDIA_HEATSHRINK_2_1, raster);
  if (!problem.empty())
    return error(problem);
  auto meta = json(cJSON_CreateObject());
  cJSON_AddStringToObject(meta.get(), "id", id.c_str());
  cJSON_AddNumberToObject(meta.get(), "copies", copies);
  cJSON_AddNumberToObject(meta.get(), "width", width);
  cJSON_AddNumberToObject(meta.get(), "media_type", media);
  if (chain) {
    cJSON_AddStringToObject(meta.get(), "cut_mode", "chain");
    cJSON_AddStringToObject(meta.get(), "chain_epoch", epoch.c_str());
  }
  return submitLabel(meta.get(), std::move(raster));
}
} // namespace

bool mcpVersion(const char *version) {
  for (const char *v : Versions)
    if (!strcmp(v, version))
      return true;
  return false;
}

// Bound parser recursion on the HTTPS task stack. cJSON strings cannot
// represent embedded NUL.
bool boundedMcpJson(const char *p, size_t size) {
  int depth = 0;
  bool quoted = false;
  for (size_t i = 0; i < size; ++i) {
    const char ch = p[i];
    if (!ch)
      return false;
    if (quoted && ch == '\\') {
      if (++i == size || !p[i] || (size - i >= 5 && !memcmp(p + i, "u0000", 5)))
        return false;
    } else if (ch == '"')
      quoted = !quoted;
    else if (!quoted && (ch == '[' || ch == '{')) {
      if (++depth > 12)
        return false;
    } else if (!quoted && (ch == ']' || ch == '}')) {
      if (--depth < 0)
        return false;
    }
  }
  return !quoted && depth == 0;
}

cJSON *mcpRequest(const cJSON *req, int &httpStatus) {
  httpStatus = 200;
  auto reply = json(cJSON_CreateObject());
  const auto *id = get(req, "id"), *params = get(req, "params");
  const bool validId = cJSON_IsString(id) ||
                       (cJSON_IsNumber(id) && std::isfinite(id->valuedouble) &&
                        std::trunc(id->valuedouble) == id->valuedouble);
  auto method = str(req, "method");
  cJSON_AddStringToObject(reply.get(), "jsonrpc", "2.0");
  cJSON_AddItemToObject(reply.get(), "id",
                        validId ? cJSON_Duplicate(id, false)
                                : cJSON_CreateNull());
  auto fail = [&](int code, const char *message) {
    auto *e = cJSON_AddObjectToObject(reply.get(), "error");
    cJSON_AddNumberToObject(e, "code", code);
    cJSON_AddStringToObject(e, "message", message);
    return reply.release();
  };
  if (!req || str(req, "jsonrpc") != "2.0" || method.empty() ||
      (id && !validId)) {
    httpStatus = 400;
    return fail(req ? -32600 : -32700, req ? "Invalid request" : "Parse error");
  }
  if (!id) {
    httpStatus = 202;
    return nullptr;
  }
  if (params && !cJSON_IsObject(params))
    return fail(-32602, "Invalid params");
  cJSON *result = nullptr;
  if (method == "initialize") {
    result = cJSON_CreateObject();
    auto v = str(params, "protocolVersion");
    cJSON_AddStringToObject(result, "protocolVersion",
                            mcpVersion(v.c_str()) ? v.c_str() : Versions[0]);
    cJSON_AddObjectToObject(cJSON_AddObjectToObject(result, "capabilities"),
                            "tools");
    auto *info = cJSON_AddObjectToObject(result, "serverInfo");
    cJSON_AddStringToObject(info, "name", "p700-printserver");
    cJSON_AddStringToObject(info, "version", version().c_str());
  } else if (method == "ping")
    result = cJSON_CreateObject();
  else if (method == "tools/list")
    result = toolList();
  else if (method == "tools/call") {
    auto name = str(params, "name");
    bool known = false;
    for (auto &tool : Tools)
      if (name == tool.name)
        known = true;
    auto *args = get(params, "arguments");
    if (!known || (args && !cJSON_IsObject(args)))
      return fail(-32602, "Unknown tool or invalid arguments");
    auto value = json(call(name, args));
    if (!value)
      return fail(-32603, "Out of memory");
    char *raw = cJSON_PrintUnformatted(value.get());
    if (!raw)
      return fail(-32603, "Out of memory");
    result = cJSON_CreateObject();
    cJSON_AddBoolToObject(result, "isError",
                          cJSON_IsFalse(get(value.get(), "ok")));
    auto *item = cJSON_CreateObject();
    cJSON_AddItemToArray(cJSON_AddArrayToObject(result, "content"), item);
    cJSON_AddStringToObject(item, "type", "text");
    cJSON_AddStringToObject(item, "text", raw);
    cJSON_free(raw);
  } else
    return fail(-32601, "Method not found");
  cJSON_AddItemToObject(reply.get(), "result", result);
  return reply.release();
}
} // namespace device
