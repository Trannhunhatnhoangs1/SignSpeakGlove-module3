#include "onset_preroll_buffer.h"
#include <math.h>
#include <string.h>

void onset_preroll_init(Module1Context_t *ctx) {
    if (!ctx) return;
    ctx->w_ptr = 0;
    ctx->onset_confirm_cnt = 0;
    ctx->offset_confirm_cnt = 0;
    ctx->current_window_len = 0;
    ctx->e_motion = 0.0f;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        ctx->prev_flex_norm[i] = 0.0f;
    }
    memset(ctx->preroll_buf, 0, sizeof(ctx->preroll_buf));
}

bool module1_check_onset_and_unroll(Module1Context_t *ctx, float a_dyn) {
    const float BETA_EFF = BETA_EFF_DEFAULT;
    const float T_ONSET  = T_ONSET_DEFAULT;

    // 1. Tính tổng tốc độ biến thiên độ gập 5 ngón tay và năng lượng E_motion(t)
    float flex_diff_sum = 0.0f;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        flex_diff_sum += fabsf(ctx->x_tilde[i] - ctx->prev_flex_norm[i]);
        ctx->prev_flex_norm[i] = ctx->x_tilde[i];
    }
    float e_motion = a_dyn + BETA_EFF * flex_diff_sum;
    ctx->e_motion = e_motion;

    // 2. Kiểm tra điều kiện vượt ngưỡng liên tiếp trong 4 khung mẫu (80 ms)
    if (e_motion >= T_ONSET) {
        ctx->onset_confirm_cnt++;
    } else {
        ctx->onset_confirm_cnt = 0;
    }

    // 3. Nếu đạt 4 khung liên tiếp -> Mở vòng (Unroll) 8 khung quá khứ vào đầu window_buf
    if (ctx->onset_confirm_cnt >= ONSET_CONFIRM_TARGET) {
        for (int k = 0; k < PREROLL_LEN; k++) {
            uint8_t hist_idx = (ctx->w_ptr + k) & 0x07; // Thứ tự từ cũ nhất (t0 - 8) đến (t0 - 1)
            for (int ch = 0; ch < TOTAL_CHANNELS; ch++) {
                ctx->window_buf[k][ch] = ctx->preroll_buf[hist_idx][ch];
            }
        }
        // Đặt khung mẫu hiện tại t0 vào vị trí Hàng 8
        for (int ch = 0; ch < TOTAL_CHANNELS; ch++) {
            ctx->window_buf[PREROLL_LEN][ch] = ctx->x_tilde[ch];
        }
        ctx->current_window_len = PREROLL_LEN + 1; // Đã có 9 hàng (0..8)
        ctx->onset_confirm_cnt  = 0;
        ctx->offset_confirm_cnt = 0;
        return true; // Báo hiệu chuyển sang STATE_CAPTURING
    }

    // 4. Nếu chưa khởi phát -> Ghi đè khung hiện tại vào bộ đệm vòng Pre-roll
    for (int ch = 0; ch < TOTAL_CHANNELS; ch++) {
        ctx->preroll_buf[ctx->w_ptr][ch] = ctx->x_tilde[ch];
    }
    ctx->w_ptr = (ctx->w_ptr + 1) & 0x07;
    return false;
}

bool module1_check_offset(Module1Context_t *ctx) {
    const float T_OFFSET = T_OFFSET_DEFAULT;

    // Tính tốc độ biến thiên độ gập để cập nhật e_motion
    float flex_diff_sum = 0.0f;
    for (int i = 0; i < NUM_FLEX_CHANNELS; i++) {
        flex_diff_sum += fabsf(ctx->x_tilde[i] - ctx->prev_flex_norm[i]);
        ctx->prev_flex_norm[i] = ctx->x_tilde[i];
    }
    float e_motion = ctx->a_dyn + BETA_EFF_DEFAULT * flex_diff_sum;
    ctx->e_motion = e_motion;

    // Nếu năng lượng chuyển động giảm xuống dưới ngưỡng dừng trong 5 khung mẫu liên tiếp (100 ms)
    if (e_motion < T_OFFSET) {
        ctx->offset_confirm_cnt++;
        if (ctx->offset_confirm_cnt >= OFFSET_CONFIRM_TARGET) {
            return true;
        }
    } else {
        ctx->offset_confirm_cnt = 0;
    }
    return false;
}

