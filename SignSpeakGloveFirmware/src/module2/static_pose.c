#include "static_pose.h"
#include "dtw_v2_config.h"
#include "static_labels.h"
#include <math.h>
#include <string.h>

#define POSE_HOLD_SAMPLES 8
#define POSE_MAX_GAP_MS 45
#define POSE_MAX_GYRO 20.0f

static const struct {
    int32_t label_id;
    DtwV2Frame mean;
} references[] = {
#include "static_references.inc"
};
#define REFERENCE_COUNT (sizeof(references) / sizeof(references[0]))
static DtwV2Config config;
static PalmDirection label_direction[STATIC_LABEL_COUNT];

uint16_t static_pose_init(void) {
    config = dtw_v2_default_config();
    /* Chữ tĩnh: Flex 50%, gia tốc 25%, bỏ con quay. */
    for (int k = 0; k < DTW_V2_CHANNELS; ++k)
        config.channel_weight[k] = k < 5 ? 0.5f / 5 : (k < STATIC_POSE_CHANNELS ? 0.25f / 3 : 0.0f);

    bool seen[STATIC_LABEL_COUNT] = {false};
    uint16_t count = 0;
    for (size_t i = 0; i < REFERENCE_COUNT; ++i) {
        const int32_t label = references[i].label_id;
        if (!seen[label]) {
            seen[label] = true;
            const char *name = static_label_name(label);
            if (!strcmp(name, "H") || !strcmp(name, "K")) label_direction[label] = PALM_LEFT;
            if (!strcmp(name, "U") || !strcmp(name, "V")) label_direction[label] = PALM_FRONT;
            ++count;
        }
    }
    return count;
}

bool static_pose_update(StaticPoseHold *hold, const DtwV2Frame frame, uint32_t time_ms) {
    if (!frame) {
        hold->count = 0;
        return false;
    }
    for (int k = 0; k < DTW_V2_CHANNELS; ++k) {
        if (!isfinite(frame[k]) || (k >= STATIC_POSE_CHANNELS && fabsf(frame[k]) > POSE_MAX_GYRO)) {
            hold->count = 0;
            return false;
        }
    }

    if (hold->count && time_ms - hold->last_ms > POSE_MAX_GAP_MS) hold->count = 0;
    hold->last_ms = time_ms;
    for (int k = 0; hold->count && k < STATIC_POSE_CHANNELS; ++k) {
        const float range = fmaxf(frame[k], hold->maximum[k]) - fminf(frame[k], hold->minimum[k]);
        if (range > (k < 5 ? 0.06f : 0.10f)) hold->count = 0;
    }
    if (hold->count == 0) {
        memcpy(hold->minimum, frame, sizeof(hold->minimum));
        memcpy(hold->maximum, frame, sizeof(hold->maximum));
        memcpy(hold->mean, frame, sizeof(hold->minimum));
        hold->count = 1;
    } else {
        if (hold->count < POSE_HOLD_SAMPLES) ++hold->count;
        for (int k = 0; k < STATIC_POSE_CHANNELS; ++k) {
            hold->minimum[k] = fminf(frame[k], hold->minimum[k]);
            hold->maximum[k] = fmaxf(frame[k], hold->maximum[k]);
            hold->mean[k] += (frame[k] - hold->mean[k]) / hold->count;
        }
    }
    return hold->count == POSE_HOLD_SAMPLES;
}

uint8_t static_pose_rank(const StaticPoseHold *hold, StaticPoseMatch top[STATIC_POSE_TOP_COUNT]) {
    return static_pose_rank_heading(hold, PALM_OFF, top);
}

uint8_t static_pose_rank_heading(const StaticPoseHold *hold, PalmDirection direction,
                                 StaticPoseMatch top[STATIC_POSE_TOP_COUNT]) {
    if (hold->count < POSE_HOLD_SAMPLES) return 0;

    float scores[STATIC_LABEL_COUNT];
    for (int i = 0; i < STATIC_LABEL_COUNT; ++i) scores[i] = INFINITY;
    for (size_t i = 0; i < REFERENCE_COUNT; ++i) {
        const int32_t label = references[i].label_id;
        const float distance = dtw_v2_frame_distance(hold->mean, references[i].mean, &config);
        if (distance < scores[label]) scores[label] = distance;
    }

    if (direction == PALM_FRONT || direction == PALM_LEFT) {
        int nearest = 0;
        for (int i = 1; i < STATIC_LABEL_COUNT; ++i)
            if (scores[i] < scores[nearest]) nearest = i;
        /* Trial weight: resolve close matches only when the original winner is H/K/U/V. */
        if (label_direction[nearest] != PALM_OFF) {
            for (int i = 0; i < STATIC_LABEL_COUNT; ++i)
                if (label_direction[i] == direction) scores[i] *= 0.8f;
        }
    }

    uint8_t count = 0;
    for (; count < STATIC_POSE_TOP_COUNT; ++count) {
        StaticPoseMatch best = {DTW_V2_LABEL_NONE, INFINITY};
        for (int i = 0; i < STATIC_LABEL_COUNT; ++i) {
            if (scores[i] < best.distance) best = (StaticPoseMatch){i, scores[i]};
        }
        if (best.label_id == DTW_V2_LABEL_NONE) break;
        top[count] = best;
        scores[best.label_id] = INFINITY;
    }
    return count;
}
