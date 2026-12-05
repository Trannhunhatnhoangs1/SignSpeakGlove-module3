#ifndef FLEX_ADC_DRIVER_H
#define FLEX_ADC_DRIVER_H

#include <stdint.h>
#include <esp_err.h>
#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

// Khởi tạo khối ADC1 cho 5 kênh cảm biến Flex
esp_err_t flex_adc_init(void);

// Đọc giá trị ADC thô (12-bit: 0..4095) của 5 kênh Flex
void flex_adc_read_raw(float flex_raw[NUM_FLEX_CHANNELS]);

#ifdef __cplusplus
}
#endif

#endif // FLEX_ADC_DRIVER_H

