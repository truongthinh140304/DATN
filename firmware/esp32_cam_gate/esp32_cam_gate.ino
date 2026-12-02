/*
 * Smart Parking IoT — ESP32-CAM Gate Firmware (AI-Thinker ESP32-CAM)
 *
 * Features:
 *  - Connects to WiFi and talks directly to the Smart Parking Server (HTTP/HTTPS)
 *  - Captures SVGA JPEG when IR1 detects a car stopping at the barrier
 *  - Uploads JPEG directly to POST /api/gate/scan-image (Server runs YOLO + PaddleOCR)
 *  - Opens SG90 Servo immediately on barrierAction == "OPEN"
 *  - Anti-spam lock when overstay_payment_required: pauses re-scanning while car waits
 *    and polls POST /api/gate/commands/claim every 1.2s so SePay penalty webhook auto-opens!
 *  - Sends heartbeat every 10s to POST /api/gate/heartbeat
 *
 * Supports BOTH hardware layouts:
 *  - ENABLE_LOCAL_SERVO = true  -> Standalone 1-board ESP32-CAM (Camera + Servo + IR)
 *  - ENABLE_LOCAL_SERVO = false -> Paired with dedicated ESP32 Barrier Controller
 *
 * Required Arduino Libraries:
 *  - ArduinoJson (v7+)
 *  - ESP32Servo (only when ENABLE_LOCAL_SERVO = true)
 *
 * CRITICAL POWER NOTE:
 *  Power Servo SG90 from an external 5V >= 2A adapter sharing common GND with ESP32-CAM.
 *  Do NOT power Servo from weak USB 5V pin or ESP32-CAM will brownout-reset when moving!
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include "esp_camera.h"

#define ENABLE_LOCAL_SERVO true
#define USE_IR1_TRIGGER true
#define USE_IR2_CLOSE_SENSOR false
#define USE_FLASH_LED false

#if ENABLE_LOCAL_SERVO
#include <ESP32Servo.h>
#endif

// ==================== USER CONFIGURATION ====================
const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";

// Example VPS URL: "https://parking.yourdomain.com" or local IP "http://192.168.1.100:4000"
const char* API_BASE_URL = "http://192.168.1.100:4000";
const char* VISION_API_KEY = "change_me_vision_service_key";
const char* GATE_ID = "main-gate-01";
const char* LOT_ID = ""; // Optional UUID; leave empty if using default lot

// ==================== PINOUT (AI-THINKER ESP32-CAM) ====================
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

const int PIN_FLASH_LED = 4;
const int PIN_IR1 = 13;    // LOW when car detected before barrier
const int PIN_SERVO = 14;  // Servo SG90 signal
const int PIN_IR2 = 15;    // Optional IR sensor after barrier

const int ANGLE_CLOSED = 60;
const int ANGLE_OPEN = 120;
const uint8_t IR_ACTIVE_LEVEL = LOW;

// ==================== TIMING ====================
const unsigned long HEARTBEAT_INTERVAL_MS = 10000UL;
const unsigned long COMMAND_POLL_NORMAL_MS = 2000UL;
const unsigned long COMMAND_POLL_WAIT_PAY_MS = 1200UL;
const unsigned long SCAN_RETRY_COOLDOWN_MS = 2500UL;
const unsigned long POST_OPEN_COOLDOWN_MS = 6000UL;
const int MAX_RETRIES_PER_CAR = 3;

#if ENABLE_LOCAL_SERVO
Servo gateServo;
#endif

bool cameraReady = false;
bool barrierOpen = false;
unsigned long barrierOpenedAt = 0;
unsigned long barrierHoldMs = 5000UL;
unsigned long lastHeartbeatAt = 0;
unsigned long lastCommandPollAt = 0;
unsigned long lastScanAt = 0;
unsigned long ignoreTriggerUntil = 0;

bool carPresentLatch = false;
bool waitingPenaltyPayment = false;
int retryCountForCurrentCar = 0;

void moveBarrierSmooth(int fromAngle, int toAngle) {
#if ENABLE_LOCAL_SERVO
  int step = (toAngle >= fromAngle) ? 2 : -2;
  if (step > 0) {
    for (int a = fromAngle; a <= toAngle; a += step) {
      gateServo.write(a);
      delay(12);
    }
  } else {
    for (int a = fromAngle; a >= toAngle; a += step) {
      gateServo.write(a);
      delay(12);
    }
  }
  gateServo.write(toAngle);
#else
  (void)fromAngle;
  (void)toAngle;
#endif
}

void openBarrier(unsigned long durationMs) {
  if (durationMs < 1500UL) durationMs = 1500UL;
  if (durationMs > 25000UL) durationMs = 25000UL;
  barrierHoldMs = durationMs;
  barrierOpenedAt = millis();
  waitingPenaltyPayment = false;
  retryCountForCurrentCar = 0;

  if (!barrierOpen) {
    barrierOpen = true;
    Serial.printf("[BARRIER] OPEN for %lu ms\n", durationMs);
    moveBarrierSmooth(ANGLE_CLOSED, ANGLE_OPEN);
  }
}

void closeBarrier() {
  if (barrierOpen) {
    barrierOpen = false;
    Serial.println("[BARRIER] CLOSED");
    moveBarrierSmooth(ANGLE_OPEN, ANGLE_CLOSED);
    ignoreTriggerUntil = millis() + POST_OPEN_COOLDOWN_MS;
  }
}

void updateBarrierTimer() {
  if (!barrierOpen) return;
  unsigned long elapsed = millis() - barrierOpenedAt;
  if (USE_IR2_CLOSE_SENSOR) {
    bool ir2Active = (digitalRead(PIN_IR2) == IR_ACTIVE_LEVEL);
    if (ir2Active && elapsed < 15000UL) return;
  }
  if (elapsed >= barrierHoldMs) {
    closeBarrier();
  }
}

bool initCamera() {
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  if (psramFound()) {
    config.frame_size = FRAMESIZE_SVGA; // 800x600: crisp for OCR, ~50KB JPEG
    config.jpeg_quality = 11;
    config.fb_count = 2;
  } else {
    config.frame_size = FRAMESIZE_VGA;
    config.jpeg_quality = 14;
    config.fb_count = 1;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[CAM] Init failed: 0x%x\n", err);
    return false;
  }
  sensor_t* s = esp_camera_sensor_get();
  if (s) {
    s->set_brightness(s, 0);
    s->set_contrast(s, 1);
    s->set_exposure_ctrl(s, 1);
    s->set_whitebal(s, 1);
  }
  return true;
}

bool beginHttp(HTTPClient& http, WiFiClient& plainClient, WiFiClientSecure& tlsClient, const String& url) {
  if (url.startsWith("https://")) {
    // For thesis demo with Let's Encrypt; replace with setCACert(...) for strict TLS pinning.
    tlsClient.setInsecure();
    return http.begin(tlsClient, url);
  }
  return http.begin(plainClient, url);
}

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;
  String url = String(API_BASE_URL) + "/api/gate/heartbeat";

  if (!beginHttp(http, plainClient, tlsClient, url)) return;
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-vision-api-key", VISION_API_KEY);

  JsonDocument doc;
  doc["gateId"] = GATE_ID;
  if (strlen(LOT_ID) > 0) doc["lotId"] = LOT_ID;
  doc["role"] = ENABLE_LOCAL_SERVO ? "ALL_IN_ONE" : "CAMERA";
  doc["deviceType"] = ENABLE_LOCAL_SERVO ? "ESP32-CAM (All-in-One)" : "ESP32-CAM";
  doc["cameraConnected"] = cameraReady;
  doc["esp32Connected"] = ENABLE_LOCAL_SERVO;
  doc["arduinoConnected"] = ENABLE_LOCAL_SERVO;
  doc["arduinoPort"] = WiFi.localIP().toString();

  String body;
  serializeJson(doc, body);
  int code = http.POST(body);
  if (code > 0) {
    Serial.printf("[HEARTBEAT] HTTP %d\n", code);
  }
  http.end();
}

void pollGateCommands() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;
  String url = String(API_BASE_URL) + "/api/gate/commands/claim";

  if (!beginHttp(http, plainClient, tlsClient, url)) return;
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-vision-api-key", VISION_API_KEY);

  JsonDocument req;
  req["gateId"] = GATE_ID;
  String body;
  serializeJson(req, body);

  int code = http.POST(body);
  if (code == 200) {
    String resp = http.getString();
    JsonDocument doc;
    if (deserializeJson(doc, resp) == DeserializationError::Ok) {
      JsonObject cmd = doc["command"];
      if (!cmd.isNull() && String(cmd["command"].as<const char*>()) == "OPEN") {
        unsigned long dur = cmd["durationMs"] | 5000UL;
        Serial.println("[COMMAND] Remote OPEN received (SePay penalty paid or Admin override)");
        openBarrier(dur);
      }
    }
  }
  http.end();
}

void captureAndScanPlate() {
  if (!cameraReady || WiFi.status() != WL_CONNECTED) return;

  if (USE_FLASH_LED) {
    digitalWrite(PIN_FLASH_LED, HIGH);
    delay(120);
  }

  // Discard stale buffered frame so we upload a fresh snapshot of the stopped car.
  camera_fb_t* stale = esp_camera_fb_get();
  if (stale) esp_camera_fb_return(stale);
  delay(80);

  camera_fb_t* fb = esp_camera_fb_get();
  if (USE_FLASH_LED) digitalWrite(PIN_FLASH_LED, LOW);

  if (!fb) {
    Serial.println("[CAM] Capture failed");
    return;
  }

  Serial.printf("[SCAN] Uploading JPEG (%u bytes)...\n", (unsigned int)fb->len);

  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;
  String url = String(API_BASE_URL) + "/api/gate/scan-image";

  if (beginHttp(http, plainClient, tlsClient, url)) {
    http.setTimeout(15000);
    http.addHeader("Content-Type", "image/jpeg");
    http.addHeader("x-vision-api-key", VISION_API_KEY);
    http.addHeader("x-gate-id", GATE_ID);
    http.addHeader("x-local-servo", ENABLE_LOCAL_SERVO ? "true" : "false");
    if (strlen(LOT_ID) > 0) http.addHeader("x-lot-id", LOT_ID);

    int code = http.POST(fb->buf, fb->len);
    if (code == 200) {
      String resp = http.getString();
      Serial.printf("[SCAN] Response: %s\n", resp.c_str());

      JsonDocument doc;
      if (deserializeJson(doc, resp) == DeserializationError::Ok) {
        String action = doc["barrierAction"] | "STAY_CLOSED";
        String reason = doc["reason"] | "";
        unsigned long dur = doc["durationMs"] | 5000UL;

        if (action == "OPEN") {
          openBarrier(dur);
        } else if (reason == "overstay_payment_required") {
          // Stop spamming scans while customer pays SePay penalty on their phone!
          waitingPenaltyPayment = true;
          Serial.println("[SCAN] Overstay blocked -> waiting for SePay penalty auto-open command");
        } else if (reason == "reentry_cooldown") {
          ignoreTriggerUntil = millis() + 4000UL;
        } else {
          retryCountForCurrentCar++;
        }
      }
    } else {
      Serial.printf("[SCAN] HTTP error %d\n", code);
      retryCountForCurrentCar++;
    }
    http.end();
  }

  esp_camera_fb_return(fb);
  lastScanAt = millis();
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("[WIFI] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000UL) {
    delay(350);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WIFI] Connected! IP=%s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\n[WIFI] Retry next cycle");
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLASH_LED, OUTPUT);
  digitalWrite(PIN_FLASH_LED, LOW);
  pinMode(PIN_IR1, INPUT_PULLUP);
  pinMode(PIN_IR2, INPUT_PULLUP);

#if ENABLE_LOCAL_SERVO
  gateServo.setPeriodHertz(50);
  gateServo.attach(PIN_SERVO, 500, 2400);
  gateServo.write(ANGLE_CLOSED);
#endif

  cameraReady = initCamera();
  connectWiFi();
  sendHeartbeat();
}

void loop() {
  unsigned long now = millis();
  updateBarrierTimer();

  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    return;
  }

  if (now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatAt = now;
    sendHeartbeat();
  }

#if ENABLE_LOCAL_SERVO
  unsigned long pollInterval = waitingPenaltyPayment
      ? COMMAND_POLL_WAIT_PAY_MS
      : COMMAND_POLL_NORMAL_MS;
  if (now - lastCommandPollAt >= pollInterval) {
    lastCommandPollAt = now;
    pollGateCommands();
  }
#endif

  if (barrierOpen || now < ignoreTriggerUntil) {
    delay(40);
    return;
  }

  bool carAtGate = USE_IR1_TRIGGER ? (digitalRead(PIN_IR1) == IR_ACTIVE_LEVEL) : true;
  if (!carAtGate) {
    if (carPresentLatch) {
      Serial.println("[IR1] Car cleared gate -> resetting cycle");
    }
    carPresentLatch = false;
    waitingPenaltyPayment = false;
    retryCountForCurrentCar = 0;
    delay(60);
    return;
  }

  if (!carPresentLatch) {
    carPresentLatch = true;
    Serial.println("[IR1] Car detected -> waiting 450ms to stabilize");
    delay(450);
  }

  if (waitingPenaltyPayment) {
    delay(80);
    return;
  }

  if (retryCountForCurrentCar < MAX_RETRIES_PER_CAR &&
      now - lastScanAt >= SCAN_RETRY_COOLDOWN_MS) {
    captureAndScanPlate();
  }
  delay(40);
}
