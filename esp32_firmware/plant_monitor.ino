/*
 * ============================================
 *  Smart Plant Monitor — ESP32 Firmware
 *  Web Server + Sensor Reading + Pump Control
 * ============================================
 * 
 *  WIRING:
 *  ┌─────────────────┬──────────┬──────────────────┐
 *  │ Komponen        │ Pin ESP32│ Keterangan        │
 *  ├─────────────────┼──────────┼──────────────────┤
 *  │ DHT22 DATA      │ GPIO 4  │ + Resistor 10K    │
 *  │ DHT22 VCC       │ 3.3V    │ pull-up ke DATA   │
 *  │ DHT22 GND       │ GND     │                   │
 *  ├─────────────────┼──────────┼──────────────────┤
 *  │ Soil Moisture AO│ GPIO 34 │ Analog input      │
 *  │ Soil Moisture VCC│ 3.3V   │                   │
 *  │ Soil Moisture GND│ GND    │                   │
 *  ├─────────────────┼──────────┼──────────────────┤
 *  │ Relay IN        │ GPIO 26 │ Kontrol pompa     │
 *  │ Relay VCC       │ 5V (Vin)│                   │
 *  │ Relay GND       │ GND     │                   │
 *  └─────────────────┴──────────┴──────────────────┘
 * 
 *  LIBRARY YANG DIBUTUHKAN (Install via Arduino Library Manager):
 *  1. "DHT sensor library" by Adafruit
 *  2. "ESPAsyncWebServer" by Me-No-Dev
 *  3. "AsyncTCP" by Me-No-Dev  
 *  4. "ArduinoJson" by Benoit Blanchon
 */

#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include <ArduinoJson.h>
#include <DHT.h>

// ========== KONFIGURASI WiFi ==========
// >>> GANTI DENGAN SSID & PASSWORD WiFi KAMU <<<
const char* WIFI_SSID     = "NAMA_WIFI_KAMU";
const char* WIFI_PASSWORD = "PASSWORD_WIFI_KAMU";

// ========== KONFIGURASI PIN ==========
#define DHT_PIN       4       // GPIO 4  — Data DHT22
#define SOIL_PIN      34      // GPIO 34 — Analog Soil Moisture
#define RELAY_PIN     26      // GPIO 26 — Relay Pompa

// ========== KONFIGURASI SENSOR ==========
#define DHT_TYPE      DHT22
#define SOIL_WET_THRESHOLD  500   // raw >= 500 → basah
#define SENSOR_READ_INTERVAL 2000 // baca sensor tiap 2 detik

// ========== GLOBAL STATE ==========
DHT dht(DHT_PIN, DHT_TYPE);
AsyncWebServer server(80);

struct SensorData {
  float temperature;
  float humidity;
  int   soilRaw;
  String soilStatus;    // "kering" atau "basah"
  String timestamp;
};

struct PumpControl {
  String mode;          // "auto" atau "manual"
  String status;        // "ON" atau "OFF"
};

SensorData sensorData = { 0, 0, 0, "kering", "" };
PumpControl pumpCtrl  = { "auto", "OFF" };

unsigned long lastSensorRead = 0;

// ========== FUNGSI: Baca Sensor ==========
void readSensors() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  
  // Validasi pembacaan DHT
  if (!isnan(t)) sensorData.temperature = t;
  if (!isnan(h)) sensorData.humidity = h;
  
  // Baca soil moisture (ADC 12-bit: 0-4095, di-map ke 0-1023)
  int rawADC = analogRead(SOIL_PIN);
  sensorData.soilRaw = map(rawADC, 0, 4095, 0, 1023);
  
  // Tentukan status tanah
  sensorData.soilStatus = (sensorData.soilRaw >= SOIL_WET_THRESHOLD) ? "basah" : "kering";
  
  // Timestamp (uptime sebagai pengganti RTC)
  unsigned long sec = millis() / 1000;
  char buf[20];
  sprintf(buf, "%02lu:%02lu:%02lu", (sec / 3600) % 24, (sec / 60) % 60, sec % 60);
  sensorData.timestamp = String(buf);
}

// ========== FUNGSI: Logika Pompa Otomatis ==========
void autoPumpLogic() {
  if (pumpCtrl.mode == "auto") {
    if (sensorData.soilStatus == "kering") {
      pumpCtrl.status = "ON";
      digitalWrite(RELAY_PIN, HIGH);
    } else {
      pumpCtrl.status = "OFF";
      digitalWrite(RELAY_PIN, LOW);
    }
  }
}

// ========== FUNGSI: Set Pompa Manual ==========
void setPump(bool on) {
  if (pumpCtrl.mode == "manual") {
    pumpCtrl.status = on ? "ON" : "OFF";
    digitalWrite(RELAY_PIN, on ? HIGH : LOW);
  }
}

// ========== FUNGSI: Build JSON Response ==========
String buildJsonResponse() {
  JsonDocument doc;
  
  JsonObject sensor = doc["sensor"].to<JsonObject>();
  sensor["temperature"] = round(sensorData.temperature * 10.0) / 10.0;
  sensor["humidity"]    = round(sensorData.humidity);
  sensor["soil_status"] = sensorData.soilStatus;
  sensor["soil_raw"]    = sensorData.soilRaw;
  sensor["timestamp"]   = sensorData.timestamp;
  
  JsonObject pump = doc["pump"].to<JsonObject>();
  pump["mode"]   = pumpCtrl.mode;
  pump["status"] = pumpCtrl.status;
  
  doc["device_online"] = true;
  
  String output;
  serializeJson(doc, output);
  return output;
}

// ========== FUNGSI: Add CORS Headers ==========
void addCorsHeaders(AsyncWebServerResponse* response) {
  response->addHeader("Access-Control-Allow-Origin", "*");
  response->addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response->addHeader("Access-Control-Allow-Headers", "Content-Type");
}

// ========== SETUP ROUTES ==========
void setupRoutes() {
  
  // GET /api/data — Ambil semua data sensor + pump
  server.on("/api/data", HTTP_GET, [](AsyncWebServerRequest *request) {
    String json = buildJsonResponse();
    AsyncWebServerResponse *response = request->beginResponse(200, "application/json", json);
    addCorsHeaders(response);
    request->send(response);
  });
  
  // POST /api/pump — Kontrol pompa { "mode": "auto|manual", "status": "ON|OFF" }
  server.on("/api/pump", HTTP_POST, 
    [](AsyncWebServerRequest *request) {},
    NULL,
    [](AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) {
      JsonDocument doc;
      DeserializationError error = deserializeJson(doc, (char*)data, len);
      
      if (error) {
        AsyncWebServerResponse *response = request->beginResponse(400, "application/json", 
          "{\"error\":\"Invalid JSON\"}");
        addCorsHeaders(response);
        request->send(response);
        return;
      }
      
      // Update mode jika dikirim
      if (doc.containsKey("mode")) {
        String mode = doc["mode"].as<String>();
        if (mode == "auto" || mode == "manual") {
          pumpCtrl.mode = mode;
        }
      }
      
      // Update status pompa (hanya di mode manual)
      if (doc.containsKey("status") && pumpCtrl.mode == "manual") {
        String status = doc["status"].as<String>();
        setPump(status == "ON");
      }
      
      // Jika baru pindah ke auto, jalankan logika otomatis
      if (pumpCtrl.mode == "auto") {
        autoPumpLogic();
      }
      
      String json = buildJsonResponse();
      AsyncWebServerResponse *response = request->beginResponse(200, "application/json", json);
      addCorsHeaders(response);
      request->send(response);
    }
  );
  
  // OPTIONS handler untuk CORS preflight
  server.on("/api/data", HTTP_OPTIONS, [](AsyncWebServerRequest *request) {
    AsyncWebServerResponse *response = request->beginResponse(204);
    addCorsHeaders(response);
    request->send(response);
  });
  
  server.on("/api/pump", HTTP_OPTIONS, [](AsyncWebServerRequest *request) {
    AsyncWebServerResponse *response = request->beginResponse(204);
    addCorsHeaders(response);
    request->send(response);
  });
}

// ========== SETUP ==========
void setup() {
  Serial.begin(115200);
  Serial.println("\n=== Smart Plant Monitor ===");
  
  // Setup pin
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW);  // Pompa OFF saat mulai
  
  // Init DHT sensor
  dht.begin();
  
  // Koneksi WiFi
  Serial.printf("Menghubungkan ke WiFi: %s", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  
  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    delay(500);
    Serial.print(".");
    attempts++;
  }
  
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n✅ WiFi Terhubung!");
    Serial.print("📡 IP Address: ");
    Serial.println(WiFi.localIP());
    Serial.println("Buka dashboard dan masukkan IP di atas.");
  } else {
    Serial.println("\n❌ Gagal konek WiFi! Cek SSID & Password.");
  }
  
  // Setup web server routes
  setupRoutes();
  server.begin();
  Serial.println("🌐 Web Server aktif di port 80");
}

// ========== LOOP ==========
void loop() {
  unsigned long now = millis();
  
  if (now - lastSensorRead >= SENSOR_READ_INTERVAL) {
    lastSensorRead = now;
    readSensors();
    autoPumpLogic();
    
    // Debug ke Serial Monitor
    Serial.printf("🌡️ %.1f°C | 💧 %d%% | 🌱 Soil: %d (%s) | 🔄 Pompa: %s (%s)\n",
      sensorData.temperature,
      (int)sensorData.humidity,
      sensorData.soilRaw,
      sensorData.soilStatus.c_str(),
      pumpCtrl.status.c_str(),
      pumpCtrl.mode.c_str()
    );
  }
}
