#include "device.hpp"
#include "boot_button.hpp"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
extern "C" void app_main() {
  device::initStorage();
  device::startNetwork();
  device::startPrinter();
  device::startBle();
  device::startWeb();
  device::startMcp();
  gpio_config_t cfg{};
  cfg.pin_bit_mask = 1ULL << 0;
  cfg.mode = GPIO_MODE_INPUT;
  cfg.pull_up_en = GPIO_PULLUP_ENABLE;
  ESP_ERROR_CHECK(gpio_config(&cfg));
  p700::BootButton boot;
  bool confirmed = false;
  while (true) {
    device::networkTick();
    device::webTick();
    device::otaTick();
    device::jobsTick();
    switch (boot.update(!gpio_get_level(GPIO_NUM_0), device::nowMs())) {
    case p700::BootAction::FlushChain: {
      auto result = device::json(device::flushChainFromButton());
      if (device::flag(result.get(), "ok"))
        ESP_LOGI("boot", "Kettenausgabe: %s", device::str(result.get(), "state").c_str());
      else
        ESP_LOGW("boot", "Kettenausgabe abgelehnt: %s", device::str(result.get(), "error").c_str());
      break;
    }
    case p700::BootAction::Pair:
      device::pairingWindow();
      break;
    case p700::BootAction::None:
      break;
    }
    if (!confirmed && device::nowMs() > 10000 && device::printerHealthy() &&
        device::bleHealthy()) {
      esp_ota_mark_app_valid_cancel_rollback();
      confirmed = true;
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}
