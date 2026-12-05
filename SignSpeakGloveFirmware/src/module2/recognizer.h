#pragma once
#include "../module1/module1_types.h"
#include <Arduino.h>

constexpr size_t TEMPLATE_SLOTS = 12;
struct GestureWindow {
  uint16_t length;
  uint32_t profile;
  uint32_t finishedAt;
  float values[MAX_WINDOW_LEN][TOTAL_CHANNELS];
};
struct GestureMatch {
  char labels[3][48];
  float distances[3];
  size_t count = 0;
};

bool beginRecognizer();
bool saveGestureTemplate(size_t slot, const String &label, const GestureWindow &window);
bool eraseGestureTemplate(size_t slot);
void listGestureTemplates();
GestureMatch recognizeGesture(const GestureWindow &window, float threshold);
uint32_t calibrationFingerprint(const CalibrationProfile_t &profile);
