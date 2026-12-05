#ifndef SIGNSPEAK_GESTURE_RECOGNITION_H
#define SIGNSPEAK_GESTURE_RECOGNITION_H

#include "dtw_v2_types.h"

#ifdef __cplusplus
extern "C" {
#endif

bool gesture_recognition_init(void);
void gesture_recognition_begin(void);
bool gesture_recognition_push_frame(const DtwV2Frame frame, DtwV2Result *result);
bool gesture_recognition_finish(DtwV2Result *result);
const char *gesture_recognition_label_name(int32_t label_id);

#ifdef __cplusplus
}
#endif

#endif /* SIGNSPEAK_GESTURE_RECOGNITION_H */
