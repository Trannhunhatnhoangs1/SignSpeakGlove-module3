/*
 * Module 2: gesture candidate transport. No NLP/database here.
 * Candidates come only from Module 2 DTW on physical sensor windows.
 * New firmware requires matching Module 3 (not legacy plain-text Notify).
 */
#include <Arduino.h>
#include <ArduinoJson.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <esp_system.h>
#include "ble_transport.h"

constexpr char SERVICE[] = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
constexpr char DATA[] = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
constexpr char CONTROL[] = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
constexpr size_t QUEUE_SIZE = 8;
struct Pending { String frame; uint32_t seq = 0; };
Pending fifo[QUEUE_SIZE];
size_t head = 0, queued = 0, offset = 0;
uint32_t sequence = 1, lastChunkAt = 0, sentAt = 0;
uint8_t attempts = 0;
bool waiting = false, halted = false, wasConnected = false;
volatile bool connected = false, lostConnection = false;
volatile uint32_t acknowledged = 0;
String session;
BLECharacteristic *dataStream;
BLE2902 *cccd;
portMUX_TYPE ackMux = portMUX_INITIALIZER_UNLOCKED;

class ServerCallbacks final : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { connected = true; }
  void onDisconnect(BLEServer *) override {
    connected = false;
    lostConnection = true;
  }
};

class ControlCallbacks final : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *characteristic) override {
    auto raw = characteristic->getValue();
    String ack(raw.c_str());
    if (ack.length() != 17 || ack.substring(0, 8) != session || ack[8] != ':') return;
    for (int i = 9; i < 17; i++) if (!isxdigit(ack[i])) return;
    uint32_t value = strtoul(ack.c_str() + 9, nullptr, 16);
    portENTER_CRITICAL(&ackMux);
    acknowledged = value;
    portEXIT_CRITICAL(&ackMux);
  }
};

// Call once per stable gesture event, from loop(), not from an ISR/BLE callback.
bool enqueueCandidates(const char *const *texts, const float *scores, size_t count,
                       const char *type) {
  if (queued == QUEUE_SIZE) { Serial.println("[FULL] Not queued"); return false; }
  if (!strcmp(type, "candidates") && (count == 0 || count > 8)) return false;
  JsonDocument doc;
  doc["v"] = 1;
  doc["session"] = session;
  doc["seq"] = sequence;
  doc["type"] = type;
  if (!strcmp(type, "candidates")) {
    JsonArray items = doc["items"].to<JsonArray>();
    for (size_t i = 0; i < count; i++) {
      if (!texts[i] || strlen(texts[i]) > 120 || !strlen(texts[i]) ||
          !isfinite(scores[i]) || scores[i] < 0 || scores[i] > 1) return false;
      JsonObject item = items.add<JsonObject>();
      item["text"] = texts[i];
      item["score"] = scores[i];
    }
  }
  String json;
  serializeJson(doc, json);
  if (json.length() > 4000) return false;
  auto &entry = fifo[(head + queued) % QUEUE_SIZE];
  entry.frame = "\n" + json + "\n"; // Leading LF resynchronizes a retry.
  entry.seq = sequence++;
  queued++;
  Serial.printf("[QUEUED] seq=%lu depth=%u\n", (unsigned long)entry.seq, (unsigned)queued);
  return true;
}

void resetAttempt() {
  offset = 0;
  attempts = 0;
  waiting = false;
  halted = false;
}

void pumpBle() {
  const bool lost = lostConnection;
  if (lost) {
    lostConnection = false;
    resetAttempt();
    cccd->setNotifications(false);
    BLEDevice::startAdvertising();
  }
  if (connected && !wasConnected) resetAttempt();
  wasConnected = connected;
  if (!queued) return;
  uint32_t ack;
  portENTER_CRITICAL(&ackMux);
  ack = acknowledged;
  portEXIT_CRITICAL(&ackMux);
  if (ack == fifo[head].seq) {
    Serial.printf("[ACK] seq=%lu\n", (unsigned long)ack);
    fifo[head].frame = "";
    head = (head + 1) % QUEUE_SIZE;
    queued--;
    resetAttempt();
    return;
  }
  if (!connected || !cccd->getNotifications() || halted) return;
  uint32_t now = millis();
  if (waiting) {
    if (now - sentAt < 2500) return;
    if (attempts >= 4) {
      halted = true; // Keep head; never silently skip a missing word.
      Serial.println("[TIMEOUT] 3 retries exhausted. Retained FIFO. Type /retry.");
      return;
    }
    offset = 0;
    waiting = false;
    Serial.println("[RETRY]");
  }
  if (now - lastChunkAt < 25) return;
  if (offset == 0) attempts++;
  String &frame = fifo[head].frame;
  size_t length = min(size_t(20), frame.length() - offset);
  dataStream->setValue(reinterpret_cast<uint8_t *>(const_cast<char *>(frame.c_str()) + offset), length);
  dataStream->notify();
  offset += length;
  lastChunkAt = now;
  if (offset == frame.length()) { waiting = true; sentAt = now; }
}

void beginBleTransport() {
  char id[9];
  snprintf(id, sizeof(id), "%08lx", (unsigned long)esp_random());
  session = id;
  BLEDevice::init("SignSpeakGlove");
  auto *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  auto *service = server->createService(SERVICE);
  dataStream = service->createCharacteristic(DATA, BLECharacteristic::PROPERTY_NOTIFY);
  cccd = new BLE2902();
  dataStream->addDescriptor(cccd);
  auto *control = service->createCharacteristic(CONTROL, BLECharacteristic::PROPERTY_WRITE);
  control->setCallbacks(new ControlCallbacks());
  service->start();
  auto *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE);
  advertising->setScanResponse(true);
  BLEDevice::startAdvertising();
  Serial.println("[BLE] SignSpeakGlove ready for real gesture candidates.");
}

void retryBleTransport() { resetAttempt(); }
