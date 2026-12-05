/*
 * Module 1 + Module 2 on the SAME ESP32 DevKit, Module 3 on Android.
 * Physical input only. Serial commands manage calibration/real template enrollment.
 * Recognition modes (/mode): hybrid = DTW v2 words + held-pose letters (default, needs
 * no threshold command), learned = user-enrolled templates, dynamic = DTW v2 words only,
 * static = held-pose letters only.
 */
#include <Arduino.h>
#include <freertos/queue.h>
#include "module1/module1_pipeline.h"
#include "module1/preprocessing/nvs_calibration.h"
#include "module2/recognizer.h"
#include "module2/static_labels.h"
#include "module2/gesture_recognition.h"
#include "module2/datn_recognizer.h"
#include "module2/static_pose.h"
#include "ble_transport.h"

static_assert(DTW_V2_CHANNELS == TOTAL_CHANNELS, "DTW v2 frames must match Module 1 channel layout");

static Module1Context_t context;
static QueueHandle_t windows, commands;
static GestureWindow captured; // loop-owned
static bool running = false, enrollment = false;
static bool calibrated = false; // acquisition-task-owned after startup
static size_t enrollmentSlot;
static String enrollmentLabel, line;
static uint32_t armedAt;
static bool overflow = false;
static volatile uint32_t dropped = 0;
static float threshold = 0; // Recognition disabled until measured threshold is configured.
static GestureMatch pendingMatch;

enum class RecognitionMode : uint8_t { Learned, Dynamic, Static, Hybrid };
struct LiveSample { float values[TOTAL_CHANNELS]; int32_t error; uint32_t timeMs; };
static RecognitionMode mode = RecognitionMode::Hybrid; // falls back to Learned if the bank fails
static QueueHandle_t samples;          // latest 50 Hz sample, written by acquisition task
static bool datnReady = false;         // DATN bank initialised
static bool hasCaptured = false;       // `captured` holds a complete real window
static bool liveStream = false;        // CSV stream of preprocessed samples (cmd 1/0)
static uint32_t liveFrame = 0;
static float poseThreshold = 0.22f;    // Static-pose cutoff (DATN default); /pose-threshold overrides, RAM only.
static StaticPoseHold poseHold = {};
static bool poseLatched = false;       // One BLE candidate set per held pose
// Hybrid: judge a new static pose only after the fingers moved clearly from the last held pose.
constexpr float POSE_CHANGE_DELTA = 0.15f;
constexpr uint32_t STATIC_HOLDOFF_MS = 1000;  // Quiet period after a dynamic gesture window.
static float poseIdle[NUM_FLEX_CHANNELS] = {};
static bool poseHasIdle = false, poseAwaiting = false;
static uint32_t staticHoldoffUntil = 0;
static void resetPoseState() {
  memset(&poseHold, 0, sizeof(poseHold));
  poseLatched = false;
  poseHasIdle = false;
  poseAwaiting = false;
}

static void onWindow(const float values[MAX_WINDOW_LEN][TOTAL_CHANNELS],
                     uint16_t length, bool partial) {
  if (partial || !calibrated || length < MIN_WINDOW_LEN ||
      length > MAX_WINDOW_LEN || context.mpu_error != ESP_OK) return;
  GestureWindow window = {};
  window.length = length;
  window.finishedAt = millis();
  window.profile = calibrationFingerprint(context.calib);
  memcpy(window.values, values, length * TOTAL_CHANNELS * sizeof(float));
  // Never run DTW, BLE, file writes or Serial output inside the 50 Hz callback.
  if (xQueueSend(windows, &window, 0) != pdTRUE) dropped++;
}

// Runs in the 50 Hz acquisition task: copy only, no Serial/BLE/DTW here.
static void onSample(const float values[TOTAL_CHANNELS], int32_t error, uint32_t timeMs) {
  if (!samples) return;
  LiveSample sample;
  memcpy(sample.values, values, sizeof(sample.values));
  sample.error = error;
  sample.timeMs = timeMs;
  xQueueOverwrite(samples, &sample);
}

static void setMatchLabel(GestureMatch &match, size_t index, const char *name, float distance) {
  size_t length = 0;
  for (; name[length] && length < sizeof(match.labels[index]) - 1; length++)
    match.labels[index][length] = name[length] == '_' ? ' ' : name[length];
  match.labels[index][length] = 0;
  match.distances[index] = distance;
}

static GestureMatch recognizeDatnBank(const GestureWindow &window) {
  GestureMatch match;
  DatnResult result;
  switch (recognizeDatnWindow(window.values, window.length, &result)) {
    case DatnStatus::Invalid: Serial.println("[DATN] Invalid gesture window"); return match;
    case DatnStatus::NotRecognized: Serial.println("[DATN] Not recognized"); return match;
    case DatnStatus::Recognized: break;
  }
  for (size_t i = 0; i < result.count; i++)
    setMatchLabel(match, i, result.items[i].name, result.items[i].distance);
  match.count = result.count;
  return match;
}

static void pollStaticPose(const LiveSample &sample) {
  const bool hybrid = mode == RecognitionMode::Hybrid;
  if (hybrid && poseHasIdle && !poseAwaiting && sample.error == ESP_OK) {
    for (size_t i = 0; i < NUM_FLEX_CHANNELS; i++)
      if (fabsf(sample.values[i] - poseIdle[i]) > POSE_CHANGE_DELTA) {
        poseAwaiting = true;
        memset(&poseHold, 0, sizeof(poseHold));
        poseLatched = false;
        break;
      }
  }
  if (hybrid && poseHasIdle && !poseAwaiting) return;
  const bool stable = static_pose_update(&poseHold, sample.error == ESP_OK ? sample.values : nullptr,
                                         sample.timeMs);
  if (!stable) { poseLatched = false; return; }
  if (poseLatched) return;
  poseLatched = true;
  if (hybrid) {
    memcpy(poseIdle, poseHold.mean, sizeof(poseIdle));
    poseHasIdle = true;
    poseAwaiting = false;
  }
  if (poseThreshold <= 0) {
    Serial.println("[LOCKED] Set /pose-threshold from measured static poses.");
    return;
  }
  StaticPoseMatch top[STATIC_POSE_TOP_COUNT];
  const uint8_t count = static_pose_rank(&poseHold, top);
  if (!count || top[0].label_id < 0 || !isfinite(top[0].distance) || top[0].distance > poseThreshold) {
    Serial.printf("[POSE] No match (best=%.5f)\n", count ? top[0].distance : -1.0f);
    return;
  }
  GestureMatch match;
  for (uint8_t i = 0; i < count && match.count < 3; i++) {
    if (top[i].label_id < 0 || !isfinite(top[i].distance) || top[i].distance > poseThreshold) break;
    setMatchLabel(match, match.count, static_label_name(top[i].label_id), top[i].distance);
    Serial.printf("[POSE] %s distance=%.5f\n", match.labels[match.count], top[i].distance);
    match.count++;
  }
  pendingMatch = match;
}

static void pumpSamples() {
  if (!samples || (!liveStream && mode != RecognitionMode::Static && mode != RecognitionMode::Hybrid)) return;
  LiveSample sample;
  if (xQueueReceive(samples, &sample, 0) != pdTRUE) return;
  if (context.state == STATE_CALIBRATION) { resetPoseState(); return; }
  if (liveStream) {
    if (sample.error != ESP_OK) {
      static uint32_t lastErrorMs = 0;
      if (millis() - lastErrorMs >= 1000) {
        lastErrorMs = millis();
        Serial.println("[LIVE_MPU_ERROR] MPU khong doc duoc; kiem tra ket noi va khoi dong lai.");
      }
      return;
    }
    char text[256];
    const int n = snprintf(text, sizeof(text),
        "%lu,%lu,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.2f,%.2f,%.2f\n",
        (unsigned long)liveFrame++, (unsigned long)sample.timeMs,
        sample.values[0], sample.values[1], sample.values[2], sample.values[3], sample.values[4],
        sample.values[5], sample.values[6], sample.values[7], sample.values[8], sample.values[9],
        sample.values[10]);
    if (n > 0 && n < (int)sizeof(text) && Serial.availableForWrite() >= n)
      Serial.write((const uint8_t *)text, n);
    return;
  }
  if (!calibrated) { resetPoseState(); return; }
  if (pendingMatch.count) return;
  // Hybrid: judge held poses only while Module 1 is idle and shortly after no dynamic window.
  if (mode == RecognitionMode::Hybrid &&
      (context.state != STATE_STANDBY || millis() < staticHoldoffUntil)) return;
  pollStaticPose(sample);
}

static void setLive(bool on) {
  liveStream = on;
  liveFrame = 0;
  if (samples) xQueueReset(samples);
  Serial.println(on ? "[LIVE] CSV stream on" : "[LIVE] CSV stream off");
}

// Same layout as the DATN firmware so tools/collect_dataset.py can parse it.
static void dumpLastWindow() {
  if (!hasCaptured) {
    Serial.println("[CSV] Chua co cu chi nao duoc ghi nhan gan day.");
    return;
  }
  Serial.println();
  Serial.printf("--- CSV DUMP CU CHI GAN NHAT (DO DAI: %u KHUNG = %u ms) ---\n",
                (unsigned)captured.length, (unsigned)(captured.length * SAMPLE_PERIOD_MS));
  Serial.println("frame,time_ms,flex1_thumb,flex2_index,flex3_mid,flex4_ring,flex5_pinky,acc_x,acc_y,acc_z,gyro_x,gyro_y,gyro_z");
  for (uint16_t r = 0; r < captured.length; r++) {
    const float *v = captured.values[r];
    Serial.printf("%u,%u,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%.2f,%.2f,%.2f\n",
                  (unsigned)r, (unsigned)(r * SAMPLE_PERIOD_MS),
                  v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9], v[10]);
  }
  Serial.println("--- HET DU LIEU CSV ---");
  Serial.println();
}

static void resetRecognitionState() {
  xQueueReset(windows);
  if (samples) xQueueReset(samples);
  resetPoseState();
}

static void onCalibration(uint8_t phase, uint8_t seconds, int32_t status,
                          const CalibrationProfile_t *) {
  Serial.printf("[CAL] phase=%u remaining=%u status=%s\n",
      phase, seconds, esp_err_to_name(status));
  if (phase == 2 && seconds == 0) {
    CalibrationProfile_t saved;
    calibrated = nvs_calibration_load(&saved) == ESP_OK;
    Serial.println(calibrated ? "[CAL] Profile available. Re-enroll after recalibration."
                              : "[CAL] No valid stored calibration; recognition blocked.");
  }
}

static void acquisitionTask(void *) {
  TickType_t next = xTaskGetTickCount();
  for (;;) {
    char command;
    if (xQueueReceive(commands, &command, 0) == pdTRUE) {
      if (command == 'c') {
        if (context.state != STATE_CALIBRATION) {
          calibrated = false;
          module1_trigger_calibration(&context);
        }
      } else if (command == 's') {
        Serial.printf("[SENSORS] %s calibrated=%d mpu=%s raw=%.0f,%.0f,%.0f,%.0f,%.0f\n",
            module1_state_to_str(context.state), calibrated,
            esp_err_to_name(context.mpu_error), context.x_raw[0], context.x_raw[1],
            context.x_raw[2], context.x_raw[3], context.x_raw[4]);
        Serial.printf("[TIMING] mean=%.3f ms jitter=%.3f ms max=%.0f us\n",
            context.timing.avg_period_ms, context.timing.jitter_std_ms,
            context.timing.max_exec_time_us);
      }
    }
    module1_pipeline_step(&context);
    vTaskDelayUntil(&next, pdMS_TO_TICKS(SAMPLE_PERIOD_MS));
  }
}

static void help() {
  Serial.println(
      "\nPhysical sensors only. UTF-8, LF/CRLF, 115200 baud.\n"
      "c : calibrate, hold open 5s then closed 5s (see CAL countdown)\n"
      "s : sensor/timing status\n"
      "/learn SLOT LABEL : record NEXT full real gesture into slot 0..11\n"
      "/cancel : cancel enrollment\n"
      "/list : stored templates\n"
      "/erase SLOT : delete template\n"
      "/threshold VALUE : enable recognition with measured DTW cutoff (0<value<=1)\n"
      "/end | /reset : queued sentence controls; /retry : retry BLE\n"
      "/mode hybrid|learned|dynamic|static : words+poses (default) | learned templates | words | poses\n"
      "/pose-threshold VALUE : static-pose cutoff (0<value<=1, default 0.22, RAM only)\n"
      "d : dump last window as CSV; 1 / 0 : live CSV stream on / off\n"
      "No built-in gestures. No word injection from Serial. ? : help");
}

static bool parseSlot(const String &text, size_t &slot) {
  if (!text.length()) return false;
  for (size_t i = 0; i < text.length(); i++) if (!isDigit(text[i])) return false;
  slot = text.toInt();
  return slot < TEMPLATE_SLOTS;
}

static void handleCommand(String command) {
  command.trim();
  if (command == "c" || command == "s") {
    if (command == "c") { enrollment = false; hasCaptured = false; resetRecognitionState(); }
    char ch = command[0];
    if (xQueueSend(commands, &ch, 0) != pdTRUE) Serial.println("[BUSY] Command queue full");
  } else if (command.startsWith("/learn ")) {
    int separator = command.indexOf(' ', 7);
    size_t slot;
    String label = separator >= 0 ? command.substring(separator + 1) : "";
    label.trim();
    bool hasLetter = false;
    for (size_t i = 0; i < label.length(); i++) {
      const uint8_t ch = uint8_t(label[i]);
      if (ch < 32 || ch == 127) { Serial.println("[INVALID] Control character"); return; }
      if (isAlpha(ch) || ch >= 128) hasLetter = true;
    }
    if (separator < 0 || !parseSlot(command.substring(7, separator), slot) ||
        !hasLetter || label.length() > 47) { Serial.println("[INVALID] /learn 0 <UTF-8 label, max47bytes>"); return; }
    enrollmentSlot = slot;
    enrollmentLabel = label;
    enrollment = true;
    armedAt = millis();
    xQueueReset(windows);
    Serial.printf("[ARMED] %s. Rest briefly, then perform one full gesture within 30s.\n", label.c_str());
  } else if (command == "d") dumpLastWindow();
  else if (command == "1") setLive(true);
  else if (command == "0") setLive(false);
  else if (command.startsWith("/mode ")) {
    String name = command.substring(6);
    name.trim();
    if (name == "learned") mode = RecognitionMode::Learned;
    else if (name == "dynamic" || name == "static" || name == "hybrid") {
      if (!datnReady) { Serial.println("[MODE] DATN bank unavailable"); return; }
      mode = name == "dynamic" ? RecognitionMode::Dynamic
           : name == "static" ? RecognitionMode::Static : RecognitionMode::Hybrid;
    } else { Serial.println("[INVALID] /mode hybrid|learned|dynamic|static"); return; }
    resetRecognitionState();
    Serial.printf("[MODE] %s\n", name.c_str());
  } else if (command.startsWith("/pose-threshold ")) {
    const char *start = command.c_str() + 16;
    char *end;
    float value = strtof(start, &end);
    if (end == start || *end || !isfinite(value) || value <= 0 || value > 1) {
      Serial.println("[INVALID] Pose threshold must be >0 and <=1"); return;
    }
    poseThreshold = value;
    Serial.printf("[POSE THRESHOLD] %.5f (RAM only; not a probability)\n", poseThreshold);
  } else if (command == "/cancel") enrollment = false;
  else if (command == "/list") listGestureTemplates();
  else if (command.startsWith("/erase ")) {
    size_t slot;
    Serial.println(parseSlot(command.substring(7), slot) && eraseGestureTemplate(slot)
        ? "[ERASED]" : "[ERASE FAILED]");
  } else if (command.startsWith("/threshold ")) {
    const char *start = command.c_str() + 11;
    char *end;
    float value = strtof(start, &end);
    if (end == start || *end || !isfinite(value) || value <= 0 || value > 1) {
      Serial.println("[INVALID] Threshold must be >0 and <=1"); return;
    }
    threshold = value;
    Serial.printf("[THRESHOLD] %.5f (RAM only; not a probability)\n", threshold);
  } else if (command == "/retry") retryBleTransport();
  else if (command == "/end" || command == "/reset") {
    if (pendingMatch.count || uxQueueMessagesWaiting(windows)) {
      Serial.println("[BUSY] Wait for queued gestures before sentence control"); return;
    }
    enqueueCandidates(nullptr, nullptr, 0, command == "/end" ? "end" : "reset");
  } else if (command.length()) help();
}

void setup() {
  Serial.begin(115200);
  windows = xQueueCreate(2, sizeof(GestureWindow));
  commands = xQueueCreate(4, sizeof(char));
  if (!windows || !commands) { Serial.println("[FATAL] Queue allocation failed"); return; }
  if (module1_pipeline_init(&context) != ESP_OK || context.mpu_init_error != ESP_OK) {
    Serial.println("[FATAL] Sensor initialization failed. Fix wiring then reboot."); return;
  }
  CalibrationProfile_t saved;
  calibrated = nvs_calibration_load(&saved) == ESP_OK;
  if (!beginRecognizer()) return;
  module1_register_callback(&context, onWindow);
  module1_register_calib_callback(&context, onCalibration);
  samples = xQueueCreate(1, sizeof(LiveSample));
  if (!samples) { Serial.println("[FATAL] Sample queue allocation failed"); return; }
  context.on_sample = onSample;
  static_pose_init();
  datnReady = gesture_recognition_init();
  if (!datnReady) {
    mode = RecognitionMode::Learned;
    Serial.println("[WARN] DATN bank unavailable; only learned mode works.");
  }
  beginBleTransport();
  if (xTaskCreatePinnedToCore(acquisitionTask, "sensors50Hz", 8192, nullptr, 5, nullptr, 1) != pdPASS) {
    Serial.println("[FATAL] Sensor task allocation failed"); return;
  }
  running = true;
  help();
  Serial.println(calibrated ? "[READY] Stored calibration loaded."
                            : "[LOCKED] Run c to calibrate real sensors first.");
}

void loop() {
  if (!running) { delay(100); return; }
  pumpBle();
  while (Serial.available()) {
    char ch = Serial.read();
    // DATN tools send bare bytes without a newline; none of these starts another command.
    if (!line.length() && !overflow && (ch == 'c' || ch == 's' || ch == 'd' || ch == '1' || ch == '0')) {
      handleCommand(String(ch));
      continue;
    }
    if (ch == '\r' || ch == '\n') {
      if (!overflow) handleCommand(line);
      else Serial.println("[INVALID] Line too long");
      line = ""; overflow = false;
    } else if (!overflow && line.length() < 160) line += ch;
    else overflow = true;
  }
  if (enrollment && millis() - armedAt > 30000) {
    enrollment = false;
    Serial.println("[LEARN TIMEOUT] No complete calibrated gesture recorded");
  }
  if (pendingMatch.count) {
    const char *labels[3];
    float scores[3];
    for (size_t i = 0; i < pendingMatch.count; i++) {
      labels[i] = pendingMatch.labels[i];
      scores[i] = 1.0f / (1.0f + pendingMatch.distances[i]);
    }
    if (enqueueCandidates(labels, scores, pendingMatch.count)) pendingMatch.count = 0;
  } else if (xQueueReceive(windows, &captured, 0) == pdTRUE) {
    hasCaptured = true;
    if (enrollment) {
      // Don't enroll a gesture that was already in progress when /learn was issued.
      if (uint32_t(captured.finishedAt - armedAt) < captured.length * SAMPLE_PERIOD_MS) return;
      bool ok = saveGestureTemplate(enrollmentSlot, enrollmentLabel, captured);
      Serial.println(ok ? "[LEARN SAVED] Real sensor template persisted."
                        : "[LEARN FAILED] Check filesystem/label.");
      enrollment = false;
    } else if (mode == RecognitionMode::Dynamic || mode == RecognitionMode::Hybrid) {
      pendingMatch = recognizeDatnBank(captured);
      for (size_t i = 0; i < pendingMatch.count; i++)
        Serial.printf("[DATN] %s distance=%.5f\n", pendingMatch.labels[i], pendingMatch.distances[i]);
      if (mode == RecognitionMode::Hybrid) {
        staticHoldoffUntil = millis() + STATIC_HOLDOFF_MS;
        resetPoseState();
      }
    } else if (mode == RecognitionMode::Static) {
      // Static letters come from held poses (pumpSamples); motion windows are ignored.
    } else if (threshold > 0) {
      pendingMatch = recognizeGesture(captured, threshold);
      for (size_t i = 0; i < pendingMatch.count; i++)
        Serial.printf("[DTW] %s distance=%.5f\n", pendingMatch.labels[i], pendingMatch.distances[i]);
    } else Serial.println("[LOCKED] Set /threshold from held-out real gesture measurements.");
  }
  pumpSamples();
  static uint32_t reportedDrops = 0;
  if (dropped != reportedDrops) {
    reportedDrops = dropped;
    Serial.printf("[OVERRUN] %lu real windows dropped; slow down/check BLE\n", (unsigned long)dropped);
  }
  delay(2);
}
