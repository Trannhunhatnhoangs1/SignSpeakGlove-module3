#include "recognizer.h"
#include "dtw_v2_config.h"
#include "dtw_v2_sequence.h"
#include <LittleFS.h>
#include <cstring>
#include <utility>

static_assert(TOTAL_CHANNELS == DTW_V2_CHANNELS, "Learned templates must match DTW v2 channels");
static_assert(MAX_WINDOW_LEN <= DTW_V2_MAX_FRAMES, "Window longer than DTW v2 limit");

namespace {
constexpr uint32_t Magic = 0x53475432; // format + preprocessing version
struct Template {
  uint32_t magic;
  uint32_t profile;
  uint16_t length;
  char label[48];
  float values[MAX_WINDOW_LEN][TOTAL_CHANNELS];
};
Template templates[TEMPLATE_SLOTS];
Template scratch; // Never allocate a 3.4 KB template on a callback stack.
bool storageReady = false;
String pathFor(size_t slot) { return "/gesture" + String(slot) + ".bin"; }
bool valid(const Template &t) {
  if (t.magic != Magic || t.length < MIN_WINDOW_LEN || t.length > MAX_WINDOW_LEN ||
      !t.label[0] || !memchr(t.label, '\0', sizeof(t.label))) return false;
  for (size_t r = 0; r < t.length; r++)
    for (size_t ch = 0; ch < TOTAL_CHANNELS; ch++)
      if (!isfinite(t.values[r][ch])) return false;
  return true;
}
}

uint32_t calibrationFingerprint(const CalibrationProfile_t &profile) {
  uint32_t hash = 2166136261u;
  const auto *bytes = reinterpret_cast<const uint8_t *>(&profile);
  for (size_t i = 0; i < sizeof(profile); i++) hash = (hash ^ bytes[i]) * 16777619u;
  return hash;
}

bool beginRecognizer() {
  // Never format automatically: preserve user-recorded real samples.
  storageReady = LittleFS.begin(false);
  if (!storageReady) {
    Serial.println("[FS ERROR] Upload empty LittleFS once using pio run -t uploadfs.");
    return false;
  }
  for (size_t i = 0; i < TEMPLATE_SLOTS; i++) {
    auto file = LittleFS.open(pathFor(i), "r");
    if (file && file.size() == sizeof(Template) &&
        file.read(reinterpret_cast<uint8_t *>(&scratch), sizeof(scratch)) == sizeof(scratch) &&
        valid(scratch)) templates[i] = scratch;
  }
  return true;
}

bool saveGestureTemplate(size_t slot, const String &label, const GestureWindow &window) {
  if (!storageReady || slot >= TEMPLATE_SLOTS || label.isEmpty() ||
      label.length() >= sizeof(scratch.label)) return false;
  memset(&scratch, 0, sizeof(scratch));
  scratch.magic = Magic;
  scratch.profile = window.profile;
  scratch.length = window.length;
  memcpy(scratch.label, label.c_str(), label.length());
  memcpy(scratch.values, window.values, sizeof(scratch.values));
  if (!valid(scratch)) return false;
  auto file = LittleFS.open("/pending.bin", "w");
  if (!file) return false;
  size_t written = file.write(reinterpret_cast<const uint8_t *>(&scratch), sizeof(scratch));
  file.flush();
  file.close();
  if (written != sizeof(scratch) || !LittleFS.rename("/pending.bin", pathFor(slot))) return false;
  templates[slot] = scratch;
  return true;
}

bool eraseGestureTemplate(size_t slot) {
  if (!storageReady || slot >= TEMPLATE_SLOTS) return false;
  if (LittleFS.exists(pathFor(slot)) && !LittleFS.remove(pathFor(slot))) return false;
  memset(&templates[slot], 0, sizeof(Template));
  return true;
}

void listGestureTemplates() {
  for (size_t i = 0; i < TEMPLATE_SLOTS; i++) {
    const auto &t = templates[i];
    if (valid(t)) Serial.printf("[TEMPLATE] %u %s frames=%u profile=%08lx\n",
        unsigned(i), t.label, t.length, (unsigned long)t.profile);
  }
}

GestureMatch recognizeGesture(const GestureWindow &window, float threshold) {
  GestureMatch result;
  const DtwV2Config dtwConfig = dtw_v2_default_config();
  // Aggregate minimum distance per label, so repeated recordings aren't duplicate words.
  const char *labels[TEMPLATE_SLOTS];
  float distances[TEMPLATE_SLOTS];
  size_t count = 0;
  for (const auto &t : templates) {
    if (!valid(t) || t.profile != window.profile) continue;
    float distance = dtw_v2_window_distance(window.values, window.length, t.values, t.length, &dtwConfig);
    if (!isfinite(distance)) continue;
    size_t index = 0;
    while (index < count && strcmp(labels[index], t.label)) index++;
    if (index == count) { labels[count] = t.label; distances[count++] = distance; }
    else distances[index] = fminf(distances[index], distance);
  }
  for (size_t i = 0; i < count; i++)
    for (size_t j = i + 1; j < count; j++)
      if (distances[j] < distances[i]) {
        std::swap(distances[i], distances[j]);
        std::swap(labels[i], labels[j]);
      }
  if (!count || distances[0] > threshold) {
    Serial.printf("[UNKNOWN] best distance=%f threshold=%f\n",
        count ? distances[0] : INFINITY, threshold);
    return result;
  }
  for (size_t i = 0; i < count && result.count < 3; i++) {
    if (distances[i] > threshold ||
        (i > 0 && (distances[i] <= 0.0f ||
                   (distances[i] - distances[0]) / distances[i] >= DTW_V2_DEFAULT_MIN_MARGIN))) break;
    strcpy(result.labels[result.count], labels[i]);
    result.distances[result.count++] = distances[i];
  }
  return result;
}
