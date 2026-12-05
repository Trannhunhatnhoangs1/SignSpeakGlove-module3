#include "zvdc_drift_comp.h"
#include <math.h>

void zvdc_init_baseline(Module1Context_t *ctx) {
    if (!ctx) return;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        ctx->baseline[i] = ctx->calib.flex_min[i];
    }
    ctx->rest_counter = 0;
}

void module1_preprocess_and_zvdc(Module1Context_t *ctx, const float x_raw[TOTAL_CHANNELS], float *a_dyn_out) {
    const float ALPHA_EMA = ALPHA_EMA_DEFAULT;
    const float ETA_ZVDC  = ETA_ZVDC_DEFAULT;
    const float DEG2RAD   = 0.017453292519943295f; // M_PI / 180.0f

    // 1. Lọc thông thấp EMA bậc nhất trên toàn bộ 11 kênh
    if (!ctx->ema_initialized) {
        for (int i = 0; i < TOTAL_CHANNELS; i++) {
            ctx->x_filt[i] = x_raw[i];
        }
        ctx->ema_initialized = true;
    } else {
        float one_minus_alpha = 1.0f - ALPHA_EMA;
        for (int i = 0; i < TOTAL_CHANNELS; i++) {
            ctx->x_filt[i] = ALPHA_EMA * x_raw[i] + one_minus_alpha * ctx->x_filt[i];
        }
    }

    // 2. Chuẩn hóa 5 kênh Flex về dải [0, 1] và gán 6 kênh IMU vào vector đầu ra x_tilde
    bool fingers_open = true;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        float denom = ctx->calib.flex_max[i] - ctx->baseline[i];
        if (fabsf(denom) < 1.0f) denom = (denom < 0.0f) ? -1.0f : 1.0f; // Bảo vệ chia cho 0
        float f_norm = (ctx->x_filt[i] - ctx->baseline[i]) / denom;
        ctx->x_tilde[i] = clip_float(f_norm, 0.0f, 1.0f);
        if (ctx->x_tilde[i] >= 0.20f) {
            fingers_open = false;
        }
    }

    // 6 kênh quán tính IMU: gia tốc (g) và con quay hồi chuyển (deg/s) đã lọc EMA
    for (int i = NUM_FLEX_CHANNELS; i < TOTAL_CHANNELS; i++) {
        ctx->x_tilde[i] = ctx->x_filt[i];
    }

    // 3. Tính gia tốc động a_dyn(t) và vận tốc góc tổng hợp Omega(t) phục vụ ZVDC
    float ax = ctx->x_tilde[5], ay = ctx->x_tilde[6], az = ctx->x_tilde[7];
    float gx = ctx->x_tilde[8], gy = ctx->x_tilde[9], gz = ctx->x_tilde[10];

    float acc_norm = sqrtf(ax * ax + ay * ay + az * az);
    float a_dyn = fabsf(acc_norm - 1.0f);
    float omega_rad = DEG2RAD * sqrtf(gx * gx + gy * gy + gz * gz);
    if (a_dyn_out) {
        *a_dyn_out = a_dyn;
    }
    ctx->a_dyn = a_dyn;

    // 4. Kiểm tra điều kiện đứng yên liên tục >= 50 khung (1.0 s) để cập nhật đường nền B_i(t)
    // - Omega < 0.05 rad/s (~ 2.86 deg/s)
    // - a_dyn < 0.04 g
    // - Cả 5 ngón tay duỗi mở (F_norm < 0.20)
    if (omega_rad < 0.05f && a_dyn < 0.04f && fingers_open) {
        if (ctx->rest_counter < 1000) {
            ctx->rest_counter++;
        }
        if (ctx->rest_counter >= 50) {
            float one_minus_eta = 1.0f - ETA_ZVDC;
            for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
                ctx->baseline[i] = one_minus_eta * ctx->baseline[i] + ETA_ZVDC * ctx->x_filt[i];
            }
        }
    } else {
        ctx->rest_counter = 0;
    }
}

