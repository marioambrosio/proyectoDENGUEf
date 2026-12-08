# Guía 4 · Actualizar a la estación meteorológica (v2)
Parte de que ya tienes desplegado el proyecto de la Guía 3 (IoT Hub, Function, SQL, Web PubSub, Static Web App).

## 1. Base de datos (2 min)
En el editor de consultas de Azure SQL ejecuta `sql/01_migracion_estacion.sql` (idempotente; si el editor rechaza varios lotes, ejecuta cada bloque separado por `-- ===`).
Al final debe devolver un número en `columnas_nuevas` y los ids de las dos tablas nuevas.

## 2. Function (5 min)
```bash
cd func-radar
npm install
npm test                      # debe terminar en "TODAS LAS PRUEBAS DE LA ESTACION PASARON"
func azure functionapp publish <tu-function-app>
```
Opcional (demostración sin hardware): en *Configuración de la Function App* agrega `SIMULAR_RED = 1`. Cada 5 min se generarán lecturas de 7 estaciones virtuales (`SIM-...`, marcadas como simuladas).
**Quítalo cuando conectes estaciones reales** si no quieres mezclar ambas en las tablas.
Comprueba: `GET https://<tu-function>.azurewebsites.net/api/estaciones` y `/api/estacion?departamento=La Paz`.

## 3. Tablero
Reemplaza `index.html` y `config.js` de tu Static Web App por los de `web-radar/` (copia tus valores de `API_BASE`/negociación en `config.js`, igual que en la Guía 3) y vuelve a desplegar.
Sin `API_BASE` el tablero funciona solo en modo demostración.

## 4. ESP8266
1. Copia `secrets.h.ejemplo` → `secrets.h` y completa WiFi, `IOTHUB_HOST`, `DEVICE_ID_STR`, **`DEVICE_KEY`** (la *Primary key* del dispositivo; ya no hace falta generar tokens), `DEPARTAMENTO` y `MUNICIPIO`.
2. En `envio_radar.ino` pon `1` en los sensores que realmente conectaste. Lo que dejes en `0` se **simula** con el clima de tu departamento.
3. Bibliotecas (Administrador de bibliotecas): PubSubClient, ArduinoJson **7**, LiquidCrystal I2C, y según el caso Adafruit BME280, BH1750, OneWire + DallasTemperature, DHT.
4. Conexiones (NodeMCU): I2C `SDA=D2`, `SCL=D1` (LCD, BME280, BH1750) · pluviómetro (reed) `D3`↔GND · anemómetro `D8` con 10 kΩ a GND · DS18B20 `D4` con 4,7 kΩ a 3,3 V · batería `A0` con divisor 100 k/47 k · LEDs `D5/D6/D7` · zumbador `D0`.
5. `MODO_DEMO 1` envía cada 30 s (demostración); cámbialo a `0` en campo (cada 5 min). Con varios nodos usa 5 min o superarás la cuota gratuita de IoT Hub (8 000 mensajes/día).
6. Monitor serie (115200): `estado`, `intervalo 300`, `casos 330` o `casos 330 2026-01-04`.

## 5. Mensaje que envía el ESP (v2)
```json
{"tipo":"sensor","v":2,"deviceId":"RADAR-01","departamento":"La Paz","municipio":"Caranavi","seq":812,"ts":"2026-12-01T14:05:00Z","intervalo":300,
 "temp":27.4,"hum":78.2,"pres":866.1,"lluvia":1.1,"viento":2.3,"rafaga":4.1,"dir":200,"lux":52000,"uv":8.2,"tagua":27.0,"bat":3.91,
 "sim":false,"real":"bme280,lluvia,viento","fw":"2.0","rssi":-61,"uptime":86400}
```
`lluvia` = mm caídos en el intervalo. Los campos que el nodo no mide se envían `null`. Los mensajes v1 (solo temp/hum) siguen funcionando.

## 6. Probar sin placa
```bash
cd esp/test_host
g++ -std=c++17 -O2 -o sim_host sim_host.cpp && node compare.js      # el gemelo C++ del ESP coincide con la referencia JS
g++ -std=c++17 -O2 -o sas_host sas_host.cpp && ./sas_host           # token SAS generado por el firmware
```
Para regenerar los perfiles climáticos con tus datos: `python herramientas/generar_perfiles.py <carpeta consolidado_estudio>`.

## 7. Siguiente paso para que tenga impacto
Pon 2-3 estaciones **reales** en sitios con vigilancia, deja correr una temporada completa y vuelve a probar con el cuaderno si el clima local mejora el pronóstico.
Hasta entonces el tablero muestra el ambiente, **no predice casos** (ver `REVISION.md`).
