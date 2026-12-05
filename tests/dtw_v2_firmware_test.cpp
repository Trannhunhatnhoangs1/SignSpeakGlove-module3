// Host test (no ESP32): the DTW v2 bank + window recognizer used by main.cpp.
// Build/run: see MODULE2_MODULE3.md ("Kiểm thử firmware trên máy tính").
#include "../SignSpeakGloveFirmware/src/module2/datn_recognizer.h"
#include "../SignSpeakGloveFirmware/src/module2/dtw_v2_bank.h"
#include "../SignSpeakGloveFirmware/src/module2/gesture_recognition.h"
#include "../SignSpeakGloveFirmware/src/module2/static_pose.h"
#include <cassert>
#include <cstdio>
#include <cstring>

int main() {
  assert(static_pose_init() > 0);
  assert(gesture_recognition_init());
  assert(dtw_v2_dynamic_label_count == 7);

  // Every bank template, replayed as one full window, must be recognised as its own word.
  unsigned recognised = 0;
  for (uint16_t t = 0; t < dtw_v2_dynamic_template_count; t++) {
    const DtwV2Template &tpl = dtw_v2_dynamic_templates[t];
    DatnResult result;
    const DatnStatus status = recognizeDatnWindow(tpl.frames, tpl.length, &result);
    assert(status == DatnStatus::Recognized);
    assert(result.count >= 1 && result.items[0].name);
    assert(std::strcmp(result.items[0].name, dtw_v2_dynamic_label_name(tpl.label_id)) == 0);
    if (result.count == 2) assert(result.items[0].distance <= result.items[1].distance);
    recognised++;
  }
  assert(recognised == dtw_v2_dynamic_template_count);

  // Invalid windows never reach the matcher.
  DatnResult result;
  const DtwV2Template &first = dtw_v2_dynamic_templates[0];
  assert(recognizeDatnWindow(first.frames, 0, &result) == DatnStatus::Invalid);
  assert(recognizeDatnWindow(first.frames, DTW_V2_MAX_FRAMES + 1, &result) == DatnStatus::Invalid);
  assert(recognizeDatnWindow(nullptr, 10, &result) == DatnStatus::Invalid);
  assert(recognizeDatnWindow(first.frames, first.length, nullptr) == DatnStatus::Invalid);

  // A hand that does not move (gyro ~ 0) is gated out even if the shape looks like a word.
  static float still[30][DTW_V2_CHANNELS];
  for (auto &frame : still) {
    for (int k = 0; k < DTW_V2_CHANNELS; k++) frame[k] = first.frames[first.length - 1][k];
    frame[8] = frame[9] = frame[10] = 0.0f;
  }
  assert(recognizeDatnWindow(still, 30, &result) != DatnStatus::Recognized);

  std::printf("DTW v2 firmware host test passed (%u templates, %u labels)\n",
              (unsigned)dtw_v2_dynamic_template_count, (unsigned)dtw_v2_dynamic_label_count);
  return 0;
}
