#include "flex_adc_driver.h"
#include <driver/adc.h>
#include <esp_log.h>

static const char *TAG = "FLEX_ADC";

// Bảng ánh xạ 5 kênh cảm biến uốn Flex trên khối ADC1 của ESP32:
// STT 1: Ngón cái    - GPIO 36 - ADC1_CHANNEL_0
// STT 2: Ngón trỏ    - GPIO 39 - ADC1_CHANNEL_3
// STT 3: Ngón giữa   - GPIO 34 - ADC1_CHANNEL_6
// STT 4: Ngón áp út  - GPIO 35 - ADC1_CHANNEL_7
// STT 5: Ngón út     - GPIO 32 - ADC1_CHANNEL_4
static const adc1_channel_t s_flex_channels[NUM_FLEX_CHANNELS] = {
    ADC1_CHANNEL_0,
    ADC1_CHANNEL_3,
    ADC1_CHANNEL_6,
    ADC1_CHANNEL_7,
    ADC1_CHANNEL_4
};

esp_err_t flex_adc_init(void) {
    esp_err_t ret;

    // Cấu hình độ phân giải 12-bit (0 .. 4095) cho khối ADC1
    ret = adc1_config_width(ADC_WIDTH_BIT_12);
    if (ret != ESP_OK) {
        ESP_LOGE(TAG, "Lỗi cấu hình độ rộng ADC1: %s", esp_err_to_name(ret));
        return ret;
    }

    // Cấu hình mức suy hao 11/12 dB cho dải điện áp làm việc đến xấp xỉ 2.6V - 3.1V
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        // Giữ DB_11: platform espressif32@6.10.0 (IDF 4.4); DB_12 là tên mới cùng mức suy giảm.
        ret = adc1_config_channel_atten(s_flex_channels[i], ADC_ATTEN_DB_11);
        if (ret != ESP_OK) {
            ESP_LOGE(TAG, "Lỗi cấu hình kênh ADC1 [%d]: %s", i, esp_err_to_name(ret));
            return ret;
        }
    }

    ESP_LOGI(TAG, "Khởi tạo thành công 5 kênh ADC1 (GPIO 36, 39, 34, 35, 32) độ phân giải 12-bit");
    return ESP_OK;
}

void flex_adc_read_raw(float flex_raw[NUM_FLEX_CHANNELS]) {
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        int raw = adc1_get_raw(s_flex_channels[i]);
        if (raw < 0) raw = 0;
        flex_raw[i] = (float)raw;
    }
}
