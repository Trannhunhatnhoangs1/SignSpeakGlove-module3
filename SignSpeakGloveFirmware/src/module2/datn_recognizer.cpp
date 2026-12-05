#include "datn_recognizer.h"
#include "gesture_recognition.h"
#include <math.h>

DatnStatus recognizeDatnWindow(const float (*frames)[DTW_V2_CHANNELS], uint16_t length,
                               DatnResult *out) {
  if (!out) return DatnStatus::Invalid;
  out->count = 0;
  if (!frames || !length || length > DTW_V2_MAX_FRAMES) return DatnStatus::Invalid;
  gesture_recognition_begin();
  DtwV2Result result = {};
  for (uint16_t i = 0; i < length; i++)
    if (!gesture_recognition_push_frame(frames[i], &result)) return DatnStatus::Invalid;
  if (!gesture_recognition_finish(&result)) return DatnStatus::Invalid;
  if (!result.accepted || result.label_id < 0 || !isfinite(result.distance))
    return DatnStatus::NotRecognized;
  out->items[0] = {gesture_recognition_label_name(result.label_id), result.distance};
  out->count = 1;
  if (result.second_label_id >= 0 && isfinite(result.second_distance)) {
    out->items[1] = {gesture_recognition_label_name(result.second_label_id), result.second_distance};
    out->count = 2;
  }
  return DatnStatus::Recognized;
}
