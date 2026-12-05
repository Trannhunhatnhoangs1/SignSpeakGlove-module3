/*
 * Module 1 + Module 2 on the SAME ESP32 DevKit, Module 3 on Android.
 * Physical input only. Serial commands manage calibration/real template enrollment.
 */
#include <Arduino.h>
#include <freertos/queue.h>
#include "module1/module1_pipeline.h"
#include "module1/preprocessing/nvs_calibration.h"
#include "module2/recognizer.h"
#include "ble_transport.h"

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
    if (command == "c") { enrollment = false; xQueueReset(windows); }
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
    if (enrollment) {
      // Don't enroll a gesture that was already in progress when /learn was issued.
      if (uint32_t(captured.finishedAt - armedAt) < captured.length * SAMPLE_PERIOD_MS) return;
      bool ok = saveGestureTemplate(enrollmentSlot, enrollmentLabel, captured);
      Serial.println(ok ? "[LEARN SAVED] Real sensor template persisted."
                        : "[LEARN FAILED] Check filesystem/label.");
      enrollment = false;
    } else if (threshold > 0) {
      pendingMatch = recognizeGesture(captured, threshold);
      for (size_t i = 0; i < pendingMatch.count; i++)
        Serial.printf("[DTW] %s distance=%.5f\n", pendingMatch.labels[i], pendingMatch.distances[i]);
    } else Serial.println("[LOCKED] Set /threshold from held-out real gesture measurements.");
  }
  static uint32_t reportedDrops = 0;
  if (dropped != reportedDrops) {
    reportedDrops = dropped;
    Serial.printf("[OVERRUN] %lu real windows dropped; slow down/check BLE\n", (unsigned long)dropped);
  }
  delay(2);
}
