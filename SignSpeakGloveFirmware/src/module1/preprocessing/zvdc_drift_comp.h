#ifndef ZVDC_DRIFT_COMP_H
#define ZVDC_DRIFT_COMP_H

#include "module1_types.h"

#ifdef __cplusplus
extern "C" {
#endif

// Hàm tiện ích giới hạn giá trị float trong khoảng [min_v, max_v]
static inline float clip_float(float val, float min_v, float max_v) {
    if (val < min_v) return min_v;
    if (val > max_v) return max_v;
    return val;
}

// Thực thi lọc EMA bậc nhất, chuẩn hóa [0, 1] cho 5 kênh Flex và tự động bù trôi đường nền ZVDC
void module1_preprocess_and_zvdc(Module1Context_t *ctx, const float x_raw[TOTAL_CHANNELS], float *a_dyn_out);

// Khởi tạo đường nền tham chiếu B_i(0) bằng giá trị duỗi thẳng F_min
void zvdc_init_baseline(Module1Context_t *ctx);

#ifdef __cplusplus
}
#endif

#endif // ZVDC_DRIFT_COMP_H

