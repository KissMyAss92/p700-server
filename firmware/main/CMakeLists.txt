find_package(Python3 REQUIRED COMPONENTS Interpreter)
file(GLOB_RECURSE WEB_FILES "${CMAKE_CURRENT_LIST_DIR}/../../web/*")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${WEB_FILES} "${CMAKE_CURRENT_LIST_DIR}/../tools/assets.py")
set(ASSET_SOURCE "${CMAKE_CURRENT_BINARY_DIR}/web_assets.cpp")
execute_process(COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_LIST_DIR}/../tools/assets.py" "${ASSET_SOURCE}" COMMAND_ERROR_IS_FATAL ANY)
idf_component_register(SRCS "app.cpp" "core.cpp" "storage.cpp" "network.cpp" "ota.cpp" "api.cpp" "web.cpp" "mcp.cpp" "mcp_server.cpp" "label.cpp" "stb/font.c" "matrix.cpp" "zint/dmatrix.c" "zint/common.c" "zint/reedsol.c" "qrcodegen/qrcodegen.c" "jobs.cpp" "printer.cpp" "ble.cpp" "${ASSET_SOURCE}"
 INCLUDE_DIRS "." REQUIRES spi_flash bootloader_support esp_wifi esp_netif nvs_flash esp_event esp_timer esp_http_server esp_https_server esp_http_client app_update json mbedtls driver esp_system bt pt_protocol pt_session pt_transport)
target_compile_features(${COMPONENT_LIB} PUBLIC cxx_std_17)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Werror=return-type)
