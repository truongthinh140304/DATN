/*
 * Smart Parking IoT — Dedicated ESP32 DevKit Barrier Controller
 *
 * Recommended 2-board architecture:
 *  - Board 1: ESP32-CAM (ENABLE_LOCAL_SERVO = false) captures & uploads plate JPEG
 *  - Board 2: ESP32 DevKit (this sketch) handles IR1/IR2 sensors, SG90 Servo,
 *             Green/Red status LEDs, Buzzer, and WiFi command polling from Server!
 *
 * Wiring:
 *  - GPIO 18 -> SG90 Servo signal (Servo VCC -> external 5V 2A, common GND!)
 *  - GPIO 19 -> IR1 sensor (before barrier, LOW when car present)
 *  - GPIO 21 -> IR2 sensor (after barrier, LOW when car passing)
 *  - GPIO 22 -> Trigger OUT to ESP32-CAM GPIO 13 (active LOW)
 *  - GPIO 25 -> Green LED (Open / Allowed)
 *  - GPIO 26 -> Red LED (Closed / Denied)
 *  - GPIO 27 -> Active Buzzer (optional)
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <ESP32Servo.h>

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";
const char* API_BASE_URL = "http://192.168.1.100:4000";
const char* VISION_API_KEY = "change_me_vision_service_key";
const char* GATE_ID = "main-gate-01";

const int PIN_SERVO = 18;
const int PIN_IR1 = 19;
const int PIN_IR2 = 21;
const int PIN_CAM_TRIGGER = 22;
const int PIN_LED_GREEN = 25;
const int PIN_LED_RED = 26;
const int PIN_BUZZER = 27;

const int ANGLE_CLOSED = 60;
const int ANGLE_OPEN = 120;
const bool USE_IR2_SENSOR = true;
const uint8_t IR_ACTIVE = LOW;

Servo gateServo;
bool gateOpen = false;
unsigned long gateOpenedAt = 0;
unsigned long gateHoldMs = 5000UL;
unsigned long lastPollAt = 0;
unsigned long lastHeartbeatAt = 0;

void moveServoSmooth(int fromA, int toA) {
  int step = (toA >= fromA) ? 2 : -2;
  if (step > 0) {
    for (int a = fromA; a <= toA; a += step) {
      gateServo.write(a);
      delay(10);
    }
  } else {
    for (int a = fromA; a >= toA; a += step) {
      gateServo.write(a);
      delay(10);
    }
  }
  gateServo.write(toA);
}

void beep(int count, int ms) {
  for (int i = 0; i < count; i++) {
    digitalWrite(PIN_BUZZER, HIGH);
    delay(ms);
    digitalWrite(PIN_BUZZER, LOW);
    if (i + 1 < count) delay(80);
  }
}

void openGate(unsigned long durationMs) {
  if (durationMs < 1500UL) durationMs = 1500UL;
  if (durationMs > 25000UL) durationMs = 25000UL;
  gateHoldMs = durationMs;
  gateOpenedAt = millis();
  if (!gateOpen) {
    gateOpen = true;
    digitalWrite(PIN_LED_GREEN, HIGH);
    digitalWrite(PIN_LED_RED, LOW);
    beep(1, 100);
    moveServoSmooth(ANGLE_CLOSED, ANGLE_OPEN);
  }
}

void closeGate() {
  if (gateOpen) {
    gateOpen = false;
    moveServoSmooth(ANGLE_OPEN, ANGLE_CLOSED);
    digitalWrite(PIN_LED_GREEN, LOW);
    digitalWrite(PIN_LED_RED, HIGH);
  }
}

bool beginHttp(HTTPClient& http, WiFiClient& plainClient, WiFiClientSecure& tlsClient, const String& url) {
  if (url.startsWith("https://")) {
    tlsClient.setInsecure();
    return http.begin(tlsClient, url);
  }
  return http.begin(plainClient, url);
}

void pollCommands() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;
  String url = String(API_BASE_URL) + "/api/gate/commands/claim";
  if (!beginHttp(http, plainClient, tlsClient, url)) return;

  http.setTimeout(4000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-vision-api-key", VISION_API_KEY);
  String payload = String("{\"gateId\":\"") + GATE_ID + "\"}";

  if (http.POST(payload) == 200) {
    JsonDocument doc;
    if (deserializeJson(doc, http.getString()) == DeserializationError::Ok) {
      JsonObject cmd = doc["command"];
      if (!cmd.isNull() && String(cmd["command"].as<const char*>()) == "OPEN") {
        openGate(cmd["durationMs"] | 5000UL);
      }
    }
  }
  http.end();
}

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  WiFiClient plainClient;
  WiFiClientSecure tlsClient;
  String url = String(API_BASE_URL) + "/api/gate/heartbeat";
  if (!beginHttp(http, plainClient, tlsClient, url)) return;

  http.setTimeout(4000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-vision-api-key", VISION_API_KEY);
  String payload = String("{\"gateId\":\"") + GATE_ID +
      "\",\"role\":\"BARRIER\",\"deviceType\":\"ESP32-Barrier\",\"esp32Connected\":true,\"arduinoPort\":\"" +
      WiFi.localIP().toString() + "\"}";
  http.POST(payload);
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_IR1, INPUT_PULLUP);
  pinMode(PIN_IR2, INPUT_PULLUP);
  pinMode(PIN_CAM_TRIGGER, OUTPUT);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);

  digitalWrite(PIN_CAM_TRIGGER, HIGH);
  digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_RED, HIGH);
  digitalWrite(PIN_BUZZER, LOW);

  gateServo.setPeriodHertz(50);
  gateServo.attach(PIN_SERVO, 500, 2400);
  gateServo.write(ANGLE_CLOSED);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) {
    delay(350);
    Serial.print(".");
  }
  Serial.printf("\n[ESP32-BARRIER] Ready IP=%s\n", WiFi.localIP().toString().c_str());
}

void loop() {
  unsigned long now = millis();

  // Mirror IR1 state to ESP32-CAM trigger pin (LOW when car present & gate closed).
  bool ir1Car = (digitalRead(PIN_IR1) == IR_ACTIVE);
  digitalWrite(PIN_CAM_TRIGGER, (ir1Car && !gateOpen) ? LOW : HIGH);

  if (gateOpen) {
    unsigned long elapsed = now - gateOpenedAt;
    bool ir2Car = USE_IR2_SENSOR && (digitalRead(PIN_IR2) == IR_ACTIVE);
    if ((!ir2Car && elapsed >= gateHoldMs) || elapsed >= 18000UL) {
      closeGate();
    }
  }

  if (now - lastPollAt >= 1000UL) {
    lastPollAt = now;
    pollCommands();
  }
  if (now - lastHeartbeatAt >= 10000UL) {
    lastHeartbeatAt = now;
    sendHeartbeat();
  }
  delay(30);
}
