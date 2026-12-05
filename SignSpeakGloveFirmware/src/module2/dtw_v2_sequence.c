#include "dtw_v2_sequence.h"
#include "dtw_v2_config.h"

#include <math.h>
#include <string.h>

bool dtw_v2_sequence_init(DtwV2Sequence *state, const DtwV2Template *reference,
                          const DtwV2Config *config) {
    if (!state || !reference || !config || !reference->frames ||
        reference->label_id < 0 || !reference->length ||
        reference->length > DTW_V2_MAX_FRAMES) {
        return false;
    }
    if (!dtw_v2_config_is_valid(config)) return false;

    for (uint16_t j = 0; j < reference->length; ++j) {
        for (int k = 0; k < DTW_V2_CHANNELS; ++k) {
            if (!isfinite(reference->frames[j][k])) return false;
        }
    }

    const DtwV2Template saved_ref = *reference;
    const DtwV2Config saved_cfg = *config;
    memset(state, 0, sizeof(*state));
    state->reference = saved_ref;
    state->config = saved_cfg;
    state->initialized = true;
    dtw_v2_sequence_reset(state);
    return true;
}

void dtw_v2_sequence_reset(DtwV2Sequence *state) {
    if (!state || !state->initialized) return;
    state->frames_seen = 0;
    for (uint16_t j = 0; j <= DTW_V2_MAX_FRAMES; ++j) {
        state->cost[j] = (j == 0) ? 0.0f : INFINITY;
        state->path_length[j] = 0;
    }
}

bool dtw_v2_sequence_push(DtwV2Sequence *state, const DtwV2Frame frame,
                          DtwV2SequenceScore *score) {
    if (!state || !state->initialized || !frame || !score ||
        state->frames_seen >= DTW_V2_MAX_FRAMES) {
        return false;
    }

    const uint16_t end = state->reference.length;
    const uint16_t next_i = (uint16_t)(state->frames_seen + 1);

    uint16_t j_min = 1;
    uint16_t j_max = end;
    if (state->config.band_radius > 0) {
        const uint16_t r = state->config.band_radius;
        j_min = (next_i > r) ? (uint16_t)(next_i - r) : 1;
        j_max = (uint16_t)(next_i + r);
        if (j_max > end) j_max = end;
        if (j_min > end) j_min = end;
    }

    float next_cost[DTW_V2_MAX_FRAMES + 1];
    uint16_t next_len[DTW_V2_MAX_FRAMES + 1];
    for (uint16_t j = 0; j <= end; ++j) {
        next_cost[j] = INFINITY;
        next_len[j] = 0;
    }

    for (uint16_t j = j_min; j <= j_max; ++j) {
        const float local = dtw_v2_frame_distance(
            frame, state->reference.frames[j - 1], &state->config);
        if (!isfinite(local)) return false;

        /* Tie-break order: diagonal (i-1, j-1) -> top (i-1, j) -> left (i, j-1). */
        float pred_cost = state->cost[j - 1];
        uint16_t pred_len = state->path_length[j - 1];

        if (state->cost[j] < pred_cost) {
            pred_cost = state->cost[j];
            pred_len = state->path_length[j];
        }
        if (next_cost[j - 1] < pred_cost) {
            pred_cost = next_cost[j - 1];
            pred_len = next_len[j - 1];
        }

        if (!isfinite(pred_cost)) continue;

        next_cost[j] = pred_cost + local;
        next_len[j] = (uint16_t)(pred_len + 1);
        if (!isfinite(next_cost[j])) return false;
    }

    memcpy(state->cost, next_cost, (end + 1) * sizeof(next_cost[0]));
    memcpy(state->path_length, next_len, (end + 1) * sizeof(next_len[0]));
    state->frames_seen = next_i;

    score->cumulative_cost = next_cost[end];
    score->path_length = next_len[end];
    score->distance = (isfinite(next_cost[end]) && next_len[end] > 0)
                          ? (next_cost[end] / next_len[end])
                          : INFINITY;
    score->frames_seen = state->frames_seen;
    score->reference_end = end;
    score->progress = 1.0f;
    return true;
}

bool dtw_v2_sequence_open_end_score(const DtwV2Sequence *state,
                                    DtwV2SequenceScore *score) {
    if (!state || !score || !state->initialized || !state->frames_seen) {
        return false;
    }

    DtwV2SequenceScore best = {0};
    best.distance = INFINITY;

    const uint16_t length = state->reference.length;
    for (uint16_t j = 1; j <= length; ++j) {
        const float progress = (float)j / (float)length;
        if (progress < state->config.min_progress) continue;
        if (!isfinite(state->cost[j]) || state->path_length[j] == 0) continue;

        const float dist = state->cost[j] / (float)state->path_length[j];
        if (isfinite(dist) && dist <= best.distance) {
            best.cumulative_cost = state->cost[j];
            best.distance = dist;
            best.path_length = state->path_length[j];
            best.frames_seen = state->frames_seen;
            best.reference_end = j;
            best.progress = progress;
        }
    }

    if (!best.reference_end) return false;
    *score = best;
    return true;
}

float dtw_v2_window_distance(const DtwV2Frame *query, uint16_t query_length,
                             const DtwV2Frame *reference, uint16_t reference_length,
                             const DtwV2Config *config) {
    if (!query || !reference || !config || !query_length || !reference_length ||
        query_length > DTW_V2_MAX_FRAMES || reference_length > DTW_V2_MAX_FRAMES) {
        return INFINITY;
    }
    DtwV2Config cfg = *config;
    cfg.min_progress = 1.0f;  /* điểm kết thúc bắt buộc ở cuối mẫu */
    cfg.exit_progress = 1.0f;
    cfg.band_radius = 0;      /* không giới hạn dải: hai cửa sổ dài khác nhau vẫn phải so được */

    const DtwV2Template tpl = {0, reference_length, reference};
    DtwV2Sequence seq;
    if (!dtw_v2_sequence_init(&seq, &tpl, &cfg)) return INFINITY;

    DtwV2SequenceScore score;
    for (uint16_t i = 0; i < query_length; ++i) {
        if (!dtw_v2_sequence_push(&seq, query[i], &score)) return INFINITY;
    }
    if (!dtw_v2_sequence_open_end_score(&seq, &score)) return INFINITY;
    return score.distance;
}
