// Exercise the real MCP dispatcher and raster renderer with an in-memory
// printer.
#include "mcp.hpp"
#include "label.hpp"
#include "print_api.hpp"
#include <algorithm>
#include <cassert>
#include <cmath>
#include <fstream>
#include <iostream>
namespace {
int width = 4, submitted = 0, controls = 0;
std::string lastId, state, output, operation;
std::vector<uint8_t> raster;
void writeRaster(const char *name) {
  std::ofstream file(output + "/" + name + ".pgm", std::ios::binary);
  file << "P5\n" << raster.size() / 16 << " 128\n255\n";
  for (int y = 0; y < 128; ++y)
    for (size_t x = 0; x < raster.size() / 16; ++x)
      file.put((raster[x * 16 + y / 8] & (0x80 >> (y % 8))) ? 0 : 255);
  assert(file.good());
}
} // namespace
namespace device {
std::string version() { return "test"; }
cJSON *error(const std::string &s) {
  auto *v = cJSON_CreateObject();
  cJSON_AddBoolToObject(v, "ok", false);
  cJSON_AddStringToObject(v, "error", s.c_str());
  return v;
}
cJSON *printerStatus() {
  auto *v = cJSON_CreateObject();
  cJSON_AddBoolToObject(v, "ready", true);
  cJSON_AddNumberToObject(v, "width", width);
  cJSON_AddNumberToObject(v, "media_type", 1);
  return v;
}
cJSON *jobRpc(const std::string &path, const cJSON *args) {
  if (lastId.empty() || str(args, "id") != lastId)
    return error("unknown");
  if (path == "/api/jobs/cancel")
    state = "cancelled";
  auto *v = cJSON_CreateObject();
  cJSON_AddBoolToObject(v, "ok", true);
  cJSON_AddStringToObject(v, "state", state.c_str());
  if (!operation.empty())
    cJSON_AddStringToObject(v, "operation", operation.c_str());
  return v;
}
cJSON *submitChainControl(const cJSON *args, bool recover) {
  assert(str(args, "chain_epoch") == "1234567890abcdef");
  if (recover)
    assert(flag(args, "confirm_band_cleared"));
  ++controls;
  lastId = str(args, "id");
  state = "queued";
  operation = recover ? "recover" : "flush";
  return jobRpc("/api/jobs/status", args);
}
cJSON *submitLabel(cJSON *args, std::vector<uint8_t> bytes) {
  assert(num(args, "width") == width && num(args, "media_type") == 1);
  ++submitted;
  lastId = str(args, "id");
  state = "queued";
  operation = str(args, "cut_mode") == "chain" ? "chain_print" : "";
  if (!operation.empty())
    assert(str(args, "chain_epoch") == "1234567890abcdef");
  raster = std::move(bytes);
  return jobRpc("/api/jobs/status", args);
}
} // namespace device
using namespace device;
static Json request(const std::string &method,
                    const std::string &params = "{}") {
  auto req = json(cJSON_Parse(("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"" +
                               method + "\",\"params\":" + params + "}")
                                  .c_str()));
  int http;
  auto reply = json(mcpRequest(req.get(), http));
  assert(http == 200 && reply);
  return reply;
}
static Json tool(const char *name, const char *args,
                 bool expectedError = false) {
  auto reply = request("tools/call", std::string("{\"name\":\"") + name +
                                         "\",\"arguments\":" + args + "}");
  auto *result = cJSON_GetObjectItem(reply.get(), "result");
  assert(result && flag(result, "isError") == expectedError);
  auto *item = cJSON_GetArrayItem(cJSON_GetObjectItem(result, "content"), 0);
  return json(cJSON_Parse(str(item, "text").c_str()));
}
int main(int argc, char **argv) {
  assert(argc == 2);
  output = argv[1];
  auto schema = request("tools/list");
  auto *tools =
      cJSON_GetObjectItem(cJSON_GetObjectItem(schema.get(), "result"), "tools");
  assert(cJSON_GetArraySize(tools) == 6);
  auto *props = cJSON_GetObjectItem(
      cJSON_GetObjectItem(cJSON_GetArrayItem(tools, 1), "inputSchema"),
      "properties");
  for (auto *key : {"id", "data_matrix", "qr", "text", "length_mm",
                    "text_size_mm", "copies", "cut_mode", "chain_epoch"})
    assert(cJSON_IsObject(cJSON_GetObjectItem(props, key)));
  assert(mcpVersion("2025-11-25") && !mcpVersion("obsolete"));
  auto init = request("initialize", R"({"protocolVersion":"2025-03-26"})");
  assert(str(cJSON_GetObjectItem(init.get(), "result"), "protocolVersion") ==
         "2025-03-26");
  int http;
  auto notification = json(cJSON_Parse(
      R"({"jsonrpc":"2.0","method":"tools/call","params":{"name":"p700_print_text"}})"));
  assert(!mcpRequest(notification.get(), http) && http == 202 &&
         submitted == 0);
  assert(!boundedMcpJson("[[[[[[[[[[[[[", 13));
  std::string nul = R"({"id":"a\u0000b"})";
  assert(!boundedMcpJson(nul.data(), nul.size()));
  tool("p700_status", "{}");
  const char *dm = R"({"id":"dm-00001","data_matrix":"123456","length_mm":30})";
  tool("p700_print_text", dm);
  assert(raster.size() == (std::lround(30 * 180 / 25.4) - 28) * 16);
  writeRaster("dm-small");
  tool("p700_print_text", dm);
  assert(submitted == 1);
  assert(str(tool("p700_job_status", R"({"id":"dm-00001"})").get(), "state") ==
         "queued");
  assert(str(tool("p700_cancel_job", R"({"id":"dm-00001"})").get(), "state") ==
         "cancelled");
  tool("p700_print_text",
       R"({"id":"dm-00002","data_matrix":"12345678901234"})");
  writeRaster("dm-rectangle");
  tool("p700_print_text", R"({"id":"qr-00001","qr":"P700"})", true);
  tool("p700_print_text", R"({"id":"dm-00003","qr":"X","data_matrix":"Y"})",
       true);
  width = 6;
  tool("p700_print_text",
       R"({"id":"shop-0001","text":"BAT42","data_matrix":"B5","text_size_mm":4.5,"length_mm":25})");
  assert(raster.size() == 149 * 16);
  writeRaster("shop-dm-large");
  const auto immediate = raster;
  const char *shopChain =
       R"({"id":"chain-001","text":"BAT42","data_matrix":"B5","text_size_mm":4.5,"length_mm":25,"cut_mode":"chain","chain_epoch":"1234567890abcdef"})";
  tool("p700_print_text", shopChain);
  assert(raster == immediate);
  const auto previousCount = submitted;
  tool("p700_print_text", shopChain);
  assert(submitted == previousCount);
  tool("p700_print_text", R"({"id":"chain-001","text":"A"})", true);
  tool("p700_print_text", R"({"id":"chain-002","cut_mode":"chain","text":"A"})", true);
  tool("p700_print_text", R"({"id":"chain-002","cut_mode":"invalid","text":"A"})", true);
  tool("p700_flush", R"({"id":"flush-001","chain_epoch":"1234567890abcdef"})");
  tool("p700_flush", R"({"id":"flush-002"})", true);
  tool("p700_recover_chain",
       R"({"id":"recover-1","chain_epoch":"1234567890abcdef"})", true);
  tool("p700_recover_chain",
       R"({"id":"recover-1","chain_epoch":"1234567890abcdef","confirm_band_cleared":true})");
  assert(controls == 2);
  tool("p700_print_text",
       R"({"id":"shop-0002","text":"BUZ11-NCH","data_matrix":"B5","text_size_mm":3.4,"length_mm":25})");
  assert(raster.size() == 149 * 16);
  writeRaster("shop-dm-width-fallback");
  tool("p700_print_text",
       R"({"id":"shop-0003","text":"BAT42","data_matrix":"L999999999999","text_size_mm":4.5,"length_mm":25})");
  assert(raster.size() == 149 * 16);
  writeRaster("shop-dm-long-code");
  width = 12;
  tool(
      "p700_print_text",
      R"({"id":"qr-00001","qr":"P700","text":"Küche\nÖl","text_size_mm":3,"length_mm":60,"copies":3})");
  writeRaster("qr-text");
  tool("p700_print_text",
       R"({"id":"dm-00003","data_matrix":"Gerät-Öl","text":"Gerät"})");
  writeRaster("dm-utf8");
  tool("p700_print_text", R"({"id":"qr-00002","qr":"Gerät-Öl"})");
  writeRaster("qr-utf8");
  tool("p700_print_text", R"({"id":"bad-0001","copies":0,"text":"X"})", true);
  tool("p700_print_text", R"({"id":"bad-0002","text_size_mm":"3","text":"X"})",
       true);
  tool("p700_print_text",
       R"({"id":"bad-0003","length_mm":25,"text":"Ein sehr langes Etikett"})",
       true);
  tool("p700_print_text",
       R"({"id":"bad-0004","text_size_mm":12,"text":"A\nB"})", true);
  // The 6 mm reference keeps its height. Its ink count falls between the
  // original bitmap (821 dots) and the bold outline in 1.1.2 (2893 dots).
  assert(p700::renderLabel({"MCP Test", "", ""}, 6, false, raster).empty());
  int ink = 0, minY = 128, maxY = -1;
  for (size_t x = 0; x < raster.size() / 16; ++x) {
    for (int y = 0; y < 128; ++y) {
      if (raster[x * 16 + y / 8] & (0x80 >> (y % 8))) {
        ++ink;
        minY = std::min(minY, y);
        maxY = std::max(maxY, y);
      }
    }
  }
  assert(minY == 48 && maxY == 79 && ink >= 1750 && ink <= 1950);
  assert(p700::renderLabel({"ÄÖÜ\ngjy", "", ""}, 6, false, raster).empty());
  assert(p700::renderLabel({"WWWWWWWW", "", ""}, 6, false, raster).empty());
  const auto wide = raster.size();
  assert(p700::renderLabel({"iiiiiiii", "", ""}, 6, false, raster).empty());
  assert(raster.size() < wide);
  p700::Label label{"Test", "", "", 2.5, 1000};
  assert(p700::renderLabel(label, 12, false, raster).empty() &&
         raster.size() == (7086 - 28) * 16);
  assert(!p700::renderLabel(label, 12, true, raster).empty());
  label.lengthMm = 500;
  assert(p700::renderLabel(label, 12, true, raster).empty() &&
         raster.size() == (3543 - 28) * 16);
  std::cout << "MCP request, label geometry and receipt tests passed\n";
}
