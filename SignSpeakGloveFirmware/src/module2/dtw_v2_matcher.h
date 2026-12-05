#ifndef SIGNSPEAK_DTW_V2_MATCHER_H
#define SIGNSPEAK_DTW_V2_MATCHER_H

#include "dtw_v2_types.h"

#ifdef __cplusplus
extern "C" {
#endif

bool dtw_v2_matcher_init(DtwV2Matcher *matcher, const DtwV2Template *templates,
                         uint16_t count, const DtwV2Config *config);
void dtw_v2_matcher_reset(DtwV2Matcher *matcher);
bool dtw_v2_matcher_push(DtwV2Matcher *matcher, const DtwV2Frame frame,
                         DtwV2Result *result);
bool dtw_v2_matcher_get_result(const DtwV2Matcher *matcher, DtwV2Result *result);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_DTW_V2_MATCHER_H */
