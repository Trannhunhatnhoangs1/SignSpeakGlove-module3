#ifndef SIGNSPEAK_DTW_V2_TYPES_H
#define SIGNSPEAK_DTW_V2_TYPES_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define DTW_V2_CHANNELS 11
#define DTW_V2_MAX_FRAMES 75
#define DTW_V2_MAX_TEMPLATES 48
#define DTW_V2_LABEL_NONE (-1)

typedef float DtwV2Frame[DTW_V2_CHANNELS];

typedef struct {
    int32_t label_id;
    uint16_t length;
    const DtwV2Frame *frames;
} DtwV2Template;

typedef struct {
    float channel_scale[DTW_V2_CHANNELS];
    float channel_weight[DTW_V2_CHANNELS];
    float min_progress;     /* Minimum template progress [0..1] for open-end match. */
    float exit_progress;    /* Minimum template progress [0..1] to allow early exit. */
    float max_distance;     /* Maximum normalized DTW distance to accept. */
    float min_margin;       /* Minimum relative margin (second - best) / second. */
    uint16_t min_frames;    /* Minimum input frames before accepting. */
    uint16_t stable_frames; /* Consecutive qualifying frames required for early exit. */
    uint16_t band_radius;   /* Sakoe-Chiba band radius |i - j| <= band_radius (0 = full). */
} DtwV2Config;

typedef struct {
    float cumulative_cost;
    float distance;
    uint16_t path_length;
    uint16_t frames_seen;
    uint16_t reference_end;
    float progress;
} DtwV2SequenceScore;

typedef struct {
    int32_t label_id;
    float distance;
    int32_t second_label_id;
    float second_distance;
    float margin;
    float progress;
    uint16_t frames_seen;
    uint16_t reference_end;
    bool accepted;
    bool early_exit;
} DtwV2Result;

typedef struct {
    DtwV2Template reference;
    DtwV2Config config;
    float cost[DTW_V2_MAX_FRAMES + 1];
    uint16_t path_length[DTW_V2_MAX_FRAMES + 1];
    uint16_t frames_seen;
    bool initialized;
} DtwV2Sequence;

typedef struct {
    DtwV2Sequence sequences[DTW_V2_MAX_TEMPLATES];
    uint16_t template_count;
    uint16_t frames_seen;
    bool initialized;
    bool failed;
    int32_t stable_label;
    uint16_t stable_count;
    DtwV2Result latest;
} DtwV2Matcher;

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_DTW_V2_TYPES_H */
