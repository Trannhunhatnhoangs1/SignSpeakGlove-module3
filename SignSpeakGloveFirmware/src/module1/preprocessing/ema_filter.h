#ifndef EMA_FILTER_H
#define EMA_FILTER_H

#include <stdbool.h>
#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

// Khởi tạo trạng thái ban đầu của bộ lọc EMA bằng khung dữ liệu đầu tiên
void ema_filter_init(float x_filt[TOTAL_CHANNELS], const float x_raw[TOTAL_CHANNELS]);

// Cập nhật bộ lọc EMA bậc nhất cho toàn bộ 11 kênh tín hiệu
// alpha: hệ số lọc (mặc định 0.30)
void ema_filter_update(float x_filt[TOTAL_CHANNELS], const float x_raw[TOTAL_CHANNELS], float alpha);

#ifdef __cplusplus
}
#endif

#endif // EMA_FILTER_H

