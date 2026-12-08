// Radar del Dengue v2 - ESTACION METEOROLOGICA + nodo de vigilancia (ESP8266/NodeMCU) -> Azure IoT Hub
// Mide (o simula de forma realista) temperatura, humedad, presion, lluvia, viento, luz, temperatura del agua de una ovitrampa y bateria;
// recibe de la nube el nivel de riesgo y lo muestra en LCD + LEDs; notifica casos semanales por el monitor serie.
// Librerias: PubSubClient, ArduinoJson (v7), LiquidCrystal I2C (Frank de Brabander)
//            segun los sensores que montes: Adafruit BME280 + Adafruit Unified Sensor, BH1750, OneWire + DallasTemperature, DHT sensor library
#include <ESP8266WiFi.h>
#include <WiFiClientSecureBearSSL.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <time.h>
#include "secrets.h"
#include "perfiles.h"      // clima real de cada departamento (para el modo simulado)
#include "sas.h"           // token SAS generado en el propio dispositivo

#define FW_VERSION "2.0"
// ---------- Que sensores hay conectados (0 = se simula esa magnitud con el generador realista) ----------
#define USAR_BME280   0    // temperatura + humedad + presion (I2C 0x76, SDA=D2, SCL=D1, comparte bus con la LCD)
#define USAR_DHT22    0    // alternativa barata al BME280 (solo temperatura + humedad) en D4
#define USAR_LLUVIA   0    // pluviometro de balancin (reed) entre D3 y GND: 0,2794 mm por vuelco
#define USAR_VIENTO   0    // anemometro de pulsos (hall/reed) en D8 con resistencia de 10 k a GND
#define USAR_LUZ      0    // BH1750 por I2C (lux)
#define USAR_AGUA     0    // DS18B20 impermeable en D4 dentro de la ovitrampa (temperatura del agua del criadero)
#define USAR_BATERIA  0    // A0 con divisor de tension 100 k / 47 k (bateria Li-ion 1S)
#define USAR_ZUMBADOR 0    // zumbador activo en D0
#define SIN_PROTECCION 0   // 1 = sensor sin pantalla antirradiacion (simula el sobrecalentamiento diurno)
// ---------- Envio ----------
#define MODO_DEMO 1        // 1 = un mensaje cada 30 s (demostracion, ~2.900/dia); 0 = cada 5 min (campo, ~290/dia: cabe la cuota gratuita de 8.000/dia)
const int MQTT_PUERTO = 8883;
const uint8_t LCD_ADDR = 0x27, PIN_SDA = 4, PIN_SCL = 5;   // si la LCD no muestra nada prueba 0x3F
const uint8_t PIN_VERDE = 14, PIN_AMARILLO = 12, PIN_ROJO = 13, PIN_ZUM = 16;
const uint8_t PIN_DHT = 2, PIN_LLUVIA = 0, PIN_VIENTO = 15, PIN_AGUA = 2;
const float MM_POR_VUELCO = 0.2794f, MS_POR_HZ = 0.667f;   // 1 Hz del anemometro tipico = 2,4 km/h
const unsigned long PAGINA_MS = 3000, MAX_MENSAJES = 20000;
const unsigned long TOKEN_VIDA_S = 86400;                  // el token SAS se renueva solo (cada reconexion) con DEVICE_KEY

#if USAR_BME280
#include <Adafruit_BME280.h>
Adafruit_BME280 bme;
#endif
#if USAR_DHT22
#include <DHT.h>
DHT dht(PIN_DHT, DHT22);
#endif
#if USAR_LUZ
#include <BH1750.h>
BH1750 luxMeter;
#endif
#if USAR_AGUA
#include <OneWire.h>
#include <DallasTemperature.h>
OneWire onewire(PIN_AGUA); DallasTemperature ds(&onewire);
#endif
LiquidCrystal_I2C lcd(LCD_ADDR, 16, 2);
BearSSL::WiFiClientSecure net;
PubSubClient mqtt(net);
String topicEventos, topicRecibir, mqttUsuario;
const PerfilSim* PERFIL = nullptr;

// ---------- Estado ----------
struct Lectura { float temp = NAN, hum = NAN, pres = NAN, lluvia = 0, viento = NAN, rafaga = NAN, uv = NAN, tagua = NAN, bat = NAN; int dir = -1; long lux = -1; } L;
unsigned long INTERVALO_MS = MODO_DEMO ? 30000UL : 300000UL;
unsigned long seq = 0, ultimoEnvio = 0, ultimoToken = 0;
bool ultimoEnvioOk = true, holaPendiente = true;
int nivelRiesgo = -1; float probBrote = 0; int casosEsp = 0; char objetivo[11] = "";
String lineaSerie, fuentesReales;
float lluvia24h = 0, lluvia7d = 0, idon = 0;
float anilloH[24] = {0}; float anilloD[7] = {0}; int horaAnillo = -1, diaAnillo = -1;
volatile unsigned long tipsLluvia = 0, pulsosViento = 0; volatile unsigned long ultVuelco = 0, ultPulso = 0;
float vientoAcum = 0, rafagaMax = 0; int vientoN = 0; unsigned long ultMuestraViento = 0, tipsPrev = 0, pulsosPrev = 0;

// ---------- Utilidades ----------
float limitar(float v, float a, float b) { return v < a ? a : (v > b ? b : v); }
float briere(float T) { const float a = 17.8, b = 34.5; return (T <= a || T >= b) ? 0 : T * (T - a) * sqrtf(b - T) / (29 * (29 - a) * sqrtf(b - 29)); }
// Misma formula que la nube y el tablero (P = lluvia de 7 dias en mm)
float calcIdoneidad(float T, float H, float P7) { return 100 * briere(T) * (0.6f * limitar((H - 40) / 30, 0, 1) + 0.4f * limitar(P7 / 25, 0, 1)); }
float puntoRocio(float T, float H) { float g = logf(fmaxf(H, 1) / 100) + 17.62f * T / (243.12f + T); return 243.12f * g / (17.62f - g); }
String horaISO() { time_t t = time(nullptr); struct tm g; gmtime_r(&t, &g); char b[25]; strftime(b, sizeof(b), "%Y-%m-%dT%H:%M:%SZ", &g); return String(b); }
String domingoActual() { time_t t = time(nullptr); struct tm g; gmtime_r(&t, &g); t -= (time_t)g.tm_wday * 86400; gmtime_r(&t, &g); char b[11]; strftime(b, sizeof(b), "%Y-%m-%d", &g); return String(b); }
const char* puntoCardinal(int d) { static const char* N8[] = {"N", "NE", "E", "SE", "S", "SO", "O", "NO"}; return d < 0 ? "-" : N8[((d + 22) / 45) % 8]; }

// ---------- Interrupciones ----------
void ICACHE_RAM_ATTR isrLluvia() { unsigned long t = micros(); if (t - ultVuelco > 60000UL) { tipsLluvia++; ultVuelco = t; } }       // antirrebote de 60 ms
void ICACHE_RAM_ATTR isrViento() { unsigned long t = micros(); if (t - ultPulso > 2000UL) { pulsosViento++; ultPulso = t; } }

// ---------- LCD y baliza ----------
void lcdLinea(uint8_t f, const char* s) { char b[17]; snprintf(b, sizeof(b), "%-16s", s); lcd.setCursor(0, f); lcd.print(b); }
void lcdMsg(const char* a, const char* b = "") { lcdLinea(0, a); lcdLinea(1, b); }
void balizaLeds() { digitalWrite(PIN_VERDE, nivelRiesgo == 0); digitalWrite(PIN_AMARILLO, nivelRiesgo == 1); digitalWrite(PIN_ROJO, nivelRiesgo == 2); }
void balizaParpadeo() {
  static unsigned long t = 0; static bool on = false;
  if (nivelRiesgo >= 0 && nivelRiesgo < 2) return;
  if (millis() - t < (nivelRiesgo == 2 ? 400 : 1000)) return;
  t = millis(); on = !on;
  if (nivelRiesgo == 2) digitalWrite(PIN_ROJO, on); else { digitalWrite(PIN_VERDE, on); digitalWrite(PIN_AMARILLO, on); digitalWrite(PIN_ROJO, on); }
}
void pitido(int n) {
#if USAR_ZUMBADOR
  for (int i = 0; i < n; i++) { digitalWrite(PIN_ZUM, HIGH); delay(120); digitalWrite(PIN_ZUM, LOW); delay(120); }
#endif
}
void lcdPagina(uint8_t p) {
  char a[24], b[24]; static const char* NOM[] = {"BAJO", "MEDIO", "ALTO"};
  switch (p) {
    case 0: snprintf(a, sizeof(a), "T%5.1fC  H%3.0f%%", L.temp, L.hum); snprintf(b, sizeof(b), "P%4.0fhPa %s", L.pres, fuentesReales.length() ? "" : "sim"); break;
    case 1: snprintf(a, sizeof(a), "Lluvia 24h %4.1f", lluvia24h); snprintf(b, sizeof(b), "7 dias %5.1f mm", lluvia7d); break;
    case 2: snprintf(a, sizeof(a), "Viento %3.1f m/s", L.viento); snprintf(b, sizeof(b), "Raf %3.1f %s", L.rafaga, puntoCardinal(L.dir)); break;
    case 3: snprintf(a, sizeof(a), "Idoneidad %3.0f", idon); snprintf(b, sizeof(b), "Agua %4.1fC", L.tagua); break;
    case 4:
      if (nivelRiesgo < 0) { snprintf(a, sizeof(a), "Riesgo dengue"); snprintf(b, sizeof(b), "esperando nube"); }
      else { snprintf(a, sizeof(a), "Riesgo %s", NOM[nivelRiesgo]); snprintf(b, sizeof(b), "%.10s p=%2.0f%%", DEPARTAMENTO, probBrote * 100); }
      break;
    case 5: snprintf(a, sizeof(a), "%.10s", DEPARTAMENTO); snprintf(b, sizeof(b), "~%d casos %s", casosEsp, objetivo + 5); break;
    default: snprintf(a, sizeof(a), "WiFi %4d dBm", WiFi.RSSI()); snprintf(b, sizeof(b), "Msg #%lu %s", seq, ultimoEnvioOk ? "OK" : "ERR"); break;
  }
  lcdLinea(0, a); lcdLinea(1, b);
}
void lcdActualizar() {
  static uint8_t p = 0; static unsigned long t = 0;
  if (seq > 0 && millis() - t >= PAGINA_MS) { t = millis(); lcdPagina(p); p = (p + 1) % (nivelRiesgo >= 0 ? 7 : 5); if (nivelRiesgo < 0 && p == 4) p = 6; }
}

// ---------- Conexiones ----------
void conectarWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  lcdMsg("Conectando WiFi", WIFI_SSID); WiFi.mode(WIFI_STA); WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long i = millis();
  while (WiFi.status() != WL_CONNECTED) { if (millis() - i > 30000) { lcdMsg("Sin WiFi", "Reiniciando..."); delay(1000); ESP.restart(); } delay(500); Serial.print("."); }
  Serial.print("\nConectado. IP: "); Serial.println(WiFi.localIP());
}
void sincronizarHora() {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov"); lcdMsg("Sincronizando", "hora (NTP)..."); unsigned long i = millis();
  while (time(nullptr) < 1700000000) { if (millis() - i > 20000) { lcdMsg("Sin hora NTP", "Reiniciando..."); delay(1000); ESP.restart(); } delay(500); }
  Serial.println("Hora lista: " + horaISO());
}
// Mensajes nube->ESP:  {"tipo":"riesgo","dep":"La Paz","nivel":2,"prob":0.62,"casos":330,"obj":"2026-01-25"}   |   {"tipo":"config","intervalo":300}
void alRecibir(char* topic, uint8_t* payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len)) { Serial.println("C2D ilegible"); return; }
  const char* tipo = doc["tipo"] | "";
  if (strcmp(tipo, "config") == 0) { int s = doc["intervalo"] | 0; if (s >= 15 && s <= 3600) { INTERVALO_MS = s * 1000UL; Serial.printf("CONFIG: intervalo = %d s\n", s); } return; }
  if (strcmp(tipo, "riesgo") != 0) return;
  int nuevo = doc["nivel"] | -1;
  if (nuevo < 0 || nuevo > 2) return;
  nivelRiesgo = nuevo; probBrote = doc["prob"] | 0.0f; casosEsp = doc["casos"] | 0;
  strlcpy(objetivo, doc["obj"] | "", sizeof(objetivo));
  Serial.printf("RIESGO recibido: nivel %d, prob %.2f, ~%d casos (%s)\n", nivelRiesgo, probBrote, casosEsp, objetivo);
  balizaLeds(); lcdPagina(4);
  if (nuevo == 2) pitido(3);
}
void publicarJson(JsonDocument& doc, const char* etiqueta) {
  String m; serializeJson(doc, m);
  ultimoEnvioOk = mqtt.publish(topicEventos.c_str(), m.c_str());
  Serial.print(ultimoEnvioOk ? "ENVIADO " : "ERROR AL ENVIAR "); Serial.print(etiqueta); Serial.print(" "); Serial.println(m);
}
void conectarMqtt() {
  while (!mqtt.connected()) {
    Serial.print("Conectando a IoT Hub (MQTT)... "); lcdMsg("Conectando", "IoT Hub...");
#ifdef DEVICE_KEY
    static char token[400]; sas::token(IOTHUB_HOST, DEVICE_ID_STR, DEVICE_KEY, (uint32_t)time(nullptr) + TOKEN_VIDA_S, token, sizeof(token)); ultimoToken = millis();   // renovacion automatica
    const char* clave = token;
#else
    const char* clave = SAS_TOKEN;
#endif
    if (mqtt.connect(DEVICE_ID_STR, mqttUsuario.c_str(), clave)) {
      Serial.println("OK"); mqtt.subscribe(topicRecibir.c_str(), 1); holaPendiente = true; lcdMsg("IoT Hub", "Conectado"); delay(500);
    } else {
      Serial.printf("fallo, codigo=%d (reintento en 5 s)\n", mqtt.state());   // 5 = token incorrecto o vencido; 4 = clave mal copiada
      char l2[17]; snprintf(l2, sizeof(l2), "Fallo cod=%d", mqtt.state()); lcdMsg("IoT Hub", l2); delay(5000); conectarWifi();
    }
  }
}

// ---------- Sensores ----------
void iniciarSensores() {
  fuentesReales = "";
#if USAR_BME280
  if (bme.begin(0x76)) fuentesReales += "bme280,"; else Serial.println("BME280 no responde (0x76): se simula");
#endif
#if USAR_DHT22
  dht.begin(); fuentesReales += "dht22,";
#endif
#if USAR_LUZ
  if (luxMeter.begin()) fuentesReales += "bh1750,";
#endif
#if USAR_AGUA
  ds.begin(); fuentesReales += "ds18b20,";
#endif
#if USAR_LLUVIA
  pinMode(PIN_LLUVIA, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(PIN_LLUVIA), isrLluvia, FALLING); fuentesReales += "lluvia,";
#endif
#if USAR_VIENTO
  pinMode(PIN_VIENTO, INPUT); attachInterrupt(digitalPinToInterrupt(PIN_VIENTO), isrViento, RISING); fuentesReales += "viento,";
#endif
#if USAR_BATERIA
  fuentesReales += "bateria,";
#endif
  if (fuentesReales.endsWith(",")) fuentesReales.remove(fuentesReales.length() - 1);
}
void muestrearViento() {                       // cada 3 s: velocidad media y racha maxima del intervalo
#if USAR_VIENTO
  if (millis() - ultMuestraViento < 3000) return;
  noInterrupts(); unsigned long p = pulsosViento; interrupts();
  float v = (p - pulsosPrev) / ((millis() - ultMuestraViento) / 1000.0f) * MS_POR_HZ; pulsosPrev = p; ultMuestraViento = millis();
  vientoAcum += v; vientoN++; if (v > rafagaMax) rafagaMax = v;
#endif
}
void actualizarAcumulados(float mm) {          // anillos de 24 h y 7 dias para la lluvia acumulada
  time_t t = time(nullptr); struct tm g; gmtime_r(&t, &g); int h = g.tm_hour, d = (int)(t / 86400) % 7;
  if (horaAnillo < 0) { horaAnillo = h; diaAnillo = d; }
  if (h != horaAnillo) { for (int x = (horaAnillo + 1) % 24; ; x = (x + 1) % 24) { anilloH[x] = 0; if (x == h) break; } horaAnillo = h; }
  if (d != diaAnillo) { anilloD[d] = 0; diaAnillo = d; }
  anilloH[h] += mm; anilloD[d] += mm; lluvia24h = 0; lluvia7d = 0; for (int i = 0; i < 24; i++) lluvia24h += anilloH[i]; for (int i = 0; i < 7; i++) lluvia7d += anilloD[i];
}
void leerSensores() {
  double ahora = (double)time(nullptr); double dt = INTERVALO_MS / 1000.0;
  LecturaSim s = sim::lectura(*PERFIL, ahora, dt, SIN_PROTECCION);           // generador realista: se usa para lo que NO tiene sensor real
  L.temp = s.temp; L.hum = s.hum; L.pres = s.pres; L.lluvia = s.lluvia; L.viento = s.viento; L.rafaga = s.rafaga; L.dir = s.dir; L.lux = s.lux; L.uv = s.uv; L.tagua = s.tagua; L.bat = s.bat;
#if USAR_BME280
  if (fuentesReales.indexOf("bme280") >= 0) { float t = bme.readTemperature(), h = bme.readHumidity(), p = bme.readPressure() / 100.0f; if (!isnan(t) && !isnan(h)) { L.temp = t; L.hum = h; } if (!isnan(p)) L.pres = p; }
#elif USAR_DHT22
  { float t = dht.readTemperature(), h = dht.readHumidity(); if (!isnan(t) && !isnan(h)) { L.temp = t; L.hum = h; } else Serial.println("DHT22 sin lectura: se conserva la simulacion"); }
#endif
#if USAR_LLUVIA
  { noInterrupts(); unsigned long tp = tipsLluvia; interrupts(); L.lluvia = (tp - tipsPrev) * MM_POR_VUELCO; tipsPrev = tp; }
#endif
#if USAR_VIENTO
  { if (vientoN > 0) { L.viento = vientoAcum / vientoN; L.rafaga = rafagaMax; } vientoAcum = 0; vientoN = 0; rafagaMax = 0; L.dir = -1; }      // sin veleta: la direccion no se informa
#endif
#if USAR_LUZ
  { float lx = luxMeter.readLightLevel(); if (lx >= 0) { L.lux = (long)lx; L.uv = NAN; } }
#endif
#if USAR_AGUA
  { ds.requestTemperatures(); float tw = ds.getTempCByIndex(0); if (tw > -50 && tw < 80) L.tagua = tw; }
#endif
#if USAR_BATERIA
  { L.bat = analogRead(A0) / 1023.0f * 1.0f * (147.0f / 47.0f); }     // divisor 100 k + 47 k sobre el rango 0-1 V del ADC
#endif
  actualizarAcumulados(L.lluvia); idon = calcIdoneidad(L.temp, L.hum, lluvia7d);
}
void enviarHola() {
  JsonDocument d; d["tipo"] = "hola"; d["deviceId"] = DEVICE_ID_STR; d["departamento"] = DEPARTAMENTO; d["fw"] = FW_VERSION;
  publicarJson(d, "hola"); holaPendiente = !ultimoEnvioOk;
}
void campo(JsonDocument& d, const char* k, float v, int dec) {      // numero con los decimales justos; el buffer vive hasta serializar el mensaje
  static char buf[16][14]; static uint8_t i = 0; if (isnan(v)) { d[k] = nullptr; return; }
  char* b = buf[i++ & 15]; dtostrf(v, 1, dec, b); d[k] = serialized((const char*)b); }
void enviarSensor() {
  leerSensores(); seq++;
  JsonDocument d;
  d["tipo"] = "sensor"; d["v"] = 2; d["deviceId"] = DEVICE_ID_STR; d["departamento"] = DEPARTAMENTO;
#ifdef MUNICIPIO
  d["municipio"] = MUNICIPIO;
#endif
  d["seq"] = seq; d["ts"] = horaISO(); d["intervalo"] = INTERVALO_MS / 1000;
  campo(d, "temp", L.temp, 1); campo(d, "hum", L.hum, 1); campo(d, "pres", L.pres, 1); campo(d, "lluvia", L.lluvia, 1);
  campo(d, "viento", L.viento, 1); campo(d, "rafaga", L.rafaga, 1); if (L.dir >= 0) d["dir"] = L.dir; else d["dir"] = nullptr;
  if (L.lux >= 0) d["lux"] = L.lux; else d["lux"] = nullptr; campo(d, "uv", L.uv, 1); campo(d, "tagua", L.tagua, 1); campo(d, "bat", L.bat, 2);
  d["sim"] = fuentesReales.length() == 0; d["real"] = fuentesReales; d["fw"] = FW_VERSION; d["rssi"] = WiFi.RSSI(); d["uptime"] = millis() / 1000;
  publicarJson(d, "sensor"); lcdPagina(0);
}
void enviarCasos(int casos, const String& fecha) {
  JsonDocument d; d["tipo"] = "casos"; d["deviceId"] = DEVICE_ID_STR; d["departamento"] = DEPARTAMENTO; d["casos"] = casos;
  if (fecha.length() == 10) d["fecha"] = fecha;     // sin fecha, la nube asigna la semana siguiente de la serie
  publicarJson(d, "casos"); lcdMsg("Casos enviados", String(casos).c_str());
}
void leerSerie() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') { if (lineaSerie.length() < 40) lineaSerie += c; continue; }
    lineaSerie.trim();
    if (lineaSerie.startsWith("casos ")) {
      int n = atoi(lineaSerie.c_str() + 6); int sp = lineaSerie.indexOf(' ', 6);
      String f = sp > 0 ? lineaSerie.substring(sp + 1) : ""; f.trim();
      if (n >= 0 && (n > 0 || lineaSerie.charAt(6) == '0')) enviarCasos(n, f); else Serial.println("Uso: casos 330   o   casos 330 2026-01-04");
    } else if (lineaSerie.startsWith("intervalo ")) { int s = atoi(lineaSerie.c_str() + 10); if (s >= 15 && s <= 3600) { INTERVALO_MS = s * 1000UL; Serial.printf("Intervalo = %d s\n", s); } }
    else if (lineaSerie == "estado") { Serial.printf("fw %s | sensores reales: %s | T %.1f H %.0f P %.0f | lluvia24h %.1f 7d %.1f | idoneidad %.0f | msg %lu\n", FW_VERSION, fuentesReales.length() ? fuentesReales.c_str() : "ninguno (simulado)", L.temp, L.hum, L.pres, lluvia24h, lluvia7d, idon, seq); }
    else if (lineaSerie.length()) Serial.println("Comandos: casos <n> [AAAA-MM-DD] | intervalo <segundos> | estado");
    lineaSerie = "";
  }
}

void setup() {
  Serial.begin(115200); delay(500); Serial.println("\n=== Radar del Dengue v2: estacion meteorologica -> Azure IoT Hub ===");
  PERFIL = perfilPorDepartamento(DEPARTAMENTO);
  pinMode(PIN_VERDE, OUTPUT); pinMode(PIN_AMARILLO, OUTPUT); pinMode(PIN_ROJO, OUTPUT); pinMode(PIN_ZUM, OUTPUT);
  digitalWrite(PIN_VERDE, HIGH); digitalWrite(PIN_AMARILLO, HIGH); digitalWrite(PIN_ROJO, HIGH); delay(600); balizaLeds();
  Wire.begin(PIN_SDA, PIN_SCL); lcd.init(); lcd.backlight(); lcdMsg("Radar del Dengue", DEPARTAMENTO);
  iniciarSensores(); Serial.printf("Sensores reales: %s | el resto se simula con el clima de %s\n", fuentesReales.length() ? fuentesReales.c_str() : "ninguno", PERFIL->id);
  topicEventos = String("devices/") + DEVICE_ID_STR + "/messages/events/";
  topicRecibir = String("devices/") + DEVICE_ID_STR + "/messages/devicebound/#";
  mqttUsuario = String(IOTHUB_HOST) + "/" + DEVICE_ID_STR + "/?api-version=2021-04-12";
  conectarWifi(); sincronizarHora();
#ifdef IOTHUB_CA_PEM
  static BearSSL::X509List ca(IOTHUB_CA_PEM); net.setTrustAnchors(&ca); net.setX509Time(time(nullptr));   // valida el servidor (recomendado)
#else
  net.setInsecure();                       // cifra pero NO valida el servidor: solo para demostracion (ver secrets.h.ejemplo)
#endif
  mqtt.setServer(IOTHUB_HOST, MQTT_PUERTO); mqtt.setBufferSize(1024); mqtt.setKeepAlive(60); mqtt.setCallback(alRecibir);
}
void loop() {
  conectarWifi(); conectarMqtt(); mqtt.loop(); leerSerie(); muestrearViento();
  if (holaPendiente) enviarHola();
  if (seq >= MAX_MENSAJES) { static bool av = false; if (!av) { Serial.println("Tope alcanzado. Pulsa RST."); lcdMsg("Tope alcanzado", "Pulsa RST"); av = true; } return; }
  if (millis() - ultimoEnvio >= INTERVALO_MS || (seq == 0 && millis() - ultimoEnvio > 2000)) { ultimoEnvio = millis(); enviarSensor(); }
  lcdActualizar(); balizaParpadeo();
}
