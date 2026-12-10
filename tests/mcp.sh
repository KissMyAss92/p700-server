#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${IDF_PATH:?Set IDF_PATH to ESP-IDF 5.5.1 (cJSON sources required)}"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
src=firmware/main
proto=firmware/components/pt_protocol
json="$IDF_PATH/components/json/cJSON"
for unit in "$src/stb/font.c" "$src/zint/common.c" "$src/zint/reedsol.c" "$src/zint/dmatrix.c" "$src/qrcodegen/qrcodegen.c" "$proto/src/pt_protocol.c" "$json/cJSON.c"; do
  cc -std=c11 -O2 -ffunction-sections -I"$proto/include" -c "$unit" -o "$build_dir/$(basename "$unit").o"
done
c++ -std=c++17 -Wall -Wextra -I"$src" -I"$proto/include" -I"$json" tests/mcp.cpp \
  "$src/mcp.cpp" "$src/label.cpp" "$src/matrix.cpp" "$build_dir"/*.o -Wl,--gc-sections -o "$build_dir/test"
"$build_dir/test" "$build_dir"
session=firmware/components/pt_session
transport=firmware/components/pt_transport
for header in esp_err.h esp_http_server.h esp_random.h nvs.h freertos/FreeRTOS.h freertos/task.h; do
  mkdir -p "$build_dir/$(dirname "$header")"
  touch "$build_dir/$header"
done
cc -std=c11 -Wall -Wextra -I"$proto/include" -I"$session/include" -I"$transport/include" \
  -c "$session/src/pt_session.c" -o "$build_dir/session.o"
c++ -std=c++17 -Wall -Wextra -I"$build_dir" -I"$src" -I"$proto/include" -I"$json" \
  -I"$session/include" -I"$transport/include" tests/printer.cpp "$src/jobs.cpp" \
  "$build_dir/session.o" "$build_dir/pt_protocol.c.o" "$build_dir/cJSON.c.o" \
  -o "$build_dir/printer-test"
"$build_dir/printer-test"
if [ -n "${MCP_DECODER_PYTHON:-}" ]; then
  "$MCP_DECODER_PYTHON" tests/mcp-decode.py "$build_dir"
fi
