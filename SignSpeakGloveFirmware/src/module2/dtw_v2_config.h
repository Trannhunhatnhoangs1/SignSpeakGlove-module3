#ifndef SIGNSPEAK_DTW_V2_CONFIG_H
#define SIGNSPEAK_DTW_V2_CONFIG_H

#include "dtw_v2_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Default parameters (starting baseline, tunable on dataset). */
#define DTW_V2_DEFAULT_MIN_PROGRESS  0.50f
#define DTW_V2_DEFAULT_EXIT_PROGRESS 0.80f
#define DTW_V2_DEFAULT_MAX_DISTANCE  0.26f
#define DTW_V2_DEFAULT_MIN_MARGIN    0.15f
#define DTW_V2_DEFAULT_MIN_FRAMES    15
#define DTW_V2_DEFAULT_STABLE_FRAMES 3
#define DTW_V2_DEFAULT_BAND_RADIUS   20

DtwV2Config dtw_v2_default_config(void);
bool dtw_v2_config_is_valid(const DtwV2Config *config);
float dtw_v2_frame_distance(const DtwV2Frame query, const DtwV2Frame reference,
                            const DtwV2Config *config);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_DTW_V2_CONFIG_H */
