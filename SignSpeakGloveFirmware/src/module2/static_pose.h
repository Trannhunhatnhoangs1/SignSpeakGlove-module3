#ifndef SIGNSPEAK_STATIC_POSE_H
#define SIGNSPEAK_STATIC_POSE_H

#include "dtw_v2_types.h"
#include "palm_heading.h"

#ifdef __cplusplus
extern "C" {
#endif

#define STATIC_POSE_TOP_COUNT 5
#define STATIC_POSE_CHANNELS 8

typedef struct {
    DtwV2Frame mean;
    float minimum[STATIC_POSE_CHANNELS];
    float maximum[STATIC_POSE_CHANNELS];
    uint32_t last_ms;
    uint8_t count;
} StaticPoseHold;

typedef struct {
    int32_t label_id;
    float distance;
} StaticPoseMatch;

/* Build reference poses from the static letter recordings already in flash. */
uint16_t static_pose_init(void);
/* Start with zeroed state. A NULL frame denotes an invalid sensor sample. */
bool static_pose_update(StaticPoseHold *hold, const DtwV2Frame frame, uint32_t time_ms);
uint8_t static_pose_rank(const StaticPoseHold *hold, StaticPoseMatch top[STATIC_POSE_TOP_COUNT]);
uint8_t static_pose_rank_heading(const StaticPoseHold *hold, PalmDirection direction,
                                 StaticPoseMatch top[STATIC_POSE_TOP_COUNT]);

#ifdef __cplusplus
}
#endif

#endif
