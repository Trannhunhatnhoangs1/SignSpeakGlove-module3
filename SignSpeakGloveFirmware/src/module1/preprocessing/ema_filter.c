#include "ema_filter.h"

void ema_filter_init(float x_filt[TOTAL_CHANNELS], const float x_raw[TOTAL_CHANNELS]) {
    for (int i = 0; i < TOTAL_CHANNELS; i++) {
        x_filt[i] = x_raw[i];
    }
}

void ema_filter_update(float x_filt[TOTAL_CHANNELS], const float x_raw[TOTAL_CHANNELS], float alpha) {
    float one_minus_alpha = 1.0f - alpha;
    for (int i = 0; i < TOTAL_CHANNELS; i++) {
        x_filt[i] = alpha * x_raw[i] + one_minus_alpha * x_filt[i];
    }
}

