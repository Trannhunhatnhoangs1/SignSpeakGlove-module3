#include "dtw_v2_config.h"

#include <math.h>

DtwV2Config dtw_v2_default_config(void) {
    DtwV2Config cfg = {
        /* Flex [0..1], Acc [g], Gyro [deg/s] scaled by 300 to match [-1, 1] dynamic range. */
        {1.0f, 1.0f, 1.0f, 1.0f, 1.0f,
         1.0f, 1.0f, 1.0f,
         300.0f, 300.0f, 300.0f},

        /* Tuned weights for dynamic gestures: 30% Flex, 35% Acc, 35% Gyro. */
        {0.30f / 5.0f, 0.30f / 5.0f, 0.30f / 5.0f, 0.30f / 5.0f, 0.30f / 5.0f,
         0.35f / 3.0f, 0.35f / 3.0f, 0.35f / 3.0f,
         0.35f / 3.0f, 0.35f / 3.0f, 0.35f / 3.0f},

        DTW_V2_DEFAULT_MIN_PROGRESS,
        DTW_V2_DEFAULT_EXIT_PROGRESS,
        DTW_V2_DEFAULT_MAX_DISTANCE,
        DTW_V2_DEFAULT_MIN_MARGIN,
        DTW_V2_DEFAULT_MIN_FRAMES,
        DTW_V2_DEFAULT_STABLE_FRAMES,
        DTW_V2_DEFAULT_BAND_RADIUS
    };
    return cfg;
}

bool dtw_v2_config_is_valid(const DtwV2Config *config) {
    if (!config) return false;
    if (!isfinite(config->min_progress) || config->min_progress <= 0.0f ||
        config->min_progress > 1.0f) return false;
    if (!isfinite(config->exit_progress) ||
        config->exit_progress < config->min_progress ||
        config->exit_progress > 1.0f) return false;
    if (!isfinite(config->max_distance) || config->max_distance < 0.0f) return false;
    if (!isfinite(config->min_margin) || config->min_margin < 0.0f ||
        config->min_margin > 1.0f) return false;
    if (!config->min_frames || config->min_frames > DTW_V2_MAX_FRAMES) return false;
    if (!config->stable_frames || config->stable_frames > DTW_V2_MAX_FRAMES) return false;
    if (config->band_radius > DTW_V2_MAX_FRAMES) return false;

    float total_weight = 0.0f;
    for (int k = 0; k < DTW_V2_CHANNELS; ++k) {
        if (!isfinite(config->channel_scale[k]) || config->channel_scale[k] <= 0.0f) {
            return false;
        }
        if (!isfinite(config->channel_weight[k]) || config->channel_weight[k] < 0.0f) {
            return false;
        }
        total_weight += config->channel_weight[k];
    }
    return isfinite(total_weight) && total_weight > 0.0f;
}

float dtw_v2_frame_distance(const DtwV2Frame query, const DtwV2Frame reference,
                            const DtwV2Config *config) {
    if (!query || !reference || !config) return INFINITY;

    float sq_sum = 0.0f;
    float weight_sum = 0.0f;

    for (int k = 0; k < DTW_V2_CHANNELS; ++k) {
        const float s = config->channel_scale[k];
        const float w = config->channel_weight[k];
        if (!isfinite(query[k]) || !isfinite(reference[k]) ||
            !isfinite(s) || s <= 0.0f ||
            !isfinite(w) || w < 0.0f) {
            return INFINITY;
        }
        weight_sum += w;
        if (w == 0.0f) continue;

        const float diff = (query[k] - reference[k]) / s;
        sq_sum += w * diff * diff;
    }

    if (!isfinite(weight_sum) || weight_sum <= 0.0f || !isfinite(sq_sum)) {
        return INFINITY;
    }
    return sqrtf(sq_sum);
}
