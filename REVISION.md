# Revisión del proyecto y mejoras (v2)

## Qué revisé
Leí completo el esquema SQL, la Function (ingesta, API, motor del modelo, validación), el sketch del ESP8266 y el tablero, y comprobé que el motor
del modelo de la nube sigue siendo idéntico al del cuaderno (las pruebas existentes pasan). La arquitectura (ESP → IoT Hub → Function → SQL → Web PubSub → tablero)
está bien pensada: validación de mensajes, inserción idempotente, reintentos, riesgo de vuelta al ESP.

## Problemas encontrados y cómo se corrigieron
| # | Hallazgo | Corrección |
|---|---|---|
| 1 | La **idoneidad** se calculaba con la lluvia de *un mensaje* como si fuera lluvia *semanal* (la fórmula del cuaderno espera mm/semana). | Ahora se acumulan 24 h / 7 d / 14 d por dispositivo (`ingesta.js › derivar`). Si hay menos de 1 día de historia no se extrapola. |
| 2 | El token SAS del ESP era manual y vencía a los 30 días (el nodo dejaba de enviar sin aviso). | El ESP **genera y renueva solo** su token con la clave del dispositivo (`sas.h`). Verificado contra HMAC de Python. |
| 3 | `setInsecure()`: cifra pero no valida el servidor. | Opción `IOTHUB_CA_PEM` para validar el certificado (instrucciones en `secrets.h.ejemplo`). Sigue siendo `setInsecure` por defecto, **solo apto para demostración**. |
| 4 | Una lectura cada 30 s = 2 880 mensajes/día **por dispositivo**; la cuota gratuita de IoT Hub es 8 000/día (tres nodos la superan). | `MODO_DEMO` (30 s) vs campo (5 min = 288/día). El intervalo se puede cambiar desde la nube (`{"tipo":"config"}`) o por serie. |
| 5 | Las lecturas crudas crecían sin límite (la base gratuita tiene 32 MB). | Función `mantenimiento`: resumen por hora (`SensoresHora`) y borrado de crudas > 14 días. |
| 6 | "En línea" fijo en 120 s: con envío cada 5 min siempre aparecería caído. | Umbral = 3 intervalos del dispositivo. |
| 7 | El nodo solo informaba temperatura/humedad/lluvia (esta última sin significado definido). | Estación completa (ver abajo) y `lluvia` definida como **mm caídos en el intervalo**. |

## Qué se agregó
**Firmware v2 (`esp/envio_radar`)** – estación meteorológica: BME280 (T, HR, presión), pluviómetro de balancín, anemómetro, BH1750, DS18B20 en una *ovitrampa*
(temperatura del agua del criadero), batería, RSSI, versión de firmware. Cada sensor se activa con un `#define`; **lo que no está conectado se simula** con un generador
realista (la lectura indica `sim` y `real:"bme280,lluvia"`). Compatible con el mensaje v1.

**Simulación realista** (`estacion_sim.js` en la nube/tablero y su gemelo `estacion_sim.h` en el ESP; ambos dan el mismo resultado, diferencia < 1e‑4):
* Calibrada con la **climatología real** de un municipio por departamento (NASA POWER 2015‑2025 del cuaderno) y **anclada a las semanas reales de 2025‑2026**
  (la temperatura media semanal y la lluvia semanal simuladas coinciden con las reales de esa semana).
* Ciclo diario asimétrico, humedad vía punto de rocío, tormentas convectivas de tarde con vuelcos enteros del pluviómetro (0,2794 mm), frentes fríos (surazos),
  presión según la altitud, viento con ráfagas, radiación/UV según la geometría solar y la nubosidad, temperatura del agua con inercia, batería solar.
* Imperfecciones de sensor: sesgo de calibración por equipo, ruido, subcaptación de lluvia por viento, sobrecalentamiento por radiación.

**Nube** – migración `01_migracion_estacion.sql`; validación v2 con control de calidad (banderas), alertas (lluvia intensa, calor, frente frío, batería baja,
sensor atascado), rutas nuevas `estacion`, `sensor-serie`, `estaciones`, `alertas`; `simularRed` (opcional, `SIMULAR_RED=1`) mantiene viva una red de 7 estaciones virtuales
marcadas como simuladas; `mantenimiento`.

**Tablero** – sección *Estación meteorológica*: 8 tarjetas animadas, gráficos de 48 h, índice ambiental con sus componentes, alertas, red de estaciones y capa 📡 en el mapa.
Sin Azure funciona en modo demostración (red simulada acelerada); con Azure lee la API y el WebSocket.

## Pruebas (`npm test` y `esp/test_host`)
* Índices, validación v2, acumulados de lluvia, alertas y detección de sensor atascado.
* Realismo del generador: 7 departamentos × 4 años contra la climatología (temperatura media mensual dentro de ±1,5 °C y ±0,45 °C de promedio; humedad media
  anual dentro de ±3 %; lluvia anual dentro de ±10 %; presión coherente con la altitud; vuelcos enteros).
* El gemelo C++ del ESP reproduce al generador JS en 2 800 instantes (diferencia máxima 8e‑5).
* Token SAS del ESP idéntico al de Python.
* El sketch compila sin errores ni advertencias contra una **simulación** de la API de Arduino (no contra las bibliotecas reales).

## Lo que NO pude verificar (hazlo antes de confiar)
* **No compilé ni probé el firmware en una placa real** ni con las bibliotecas reales del ESP8266, y los sensores físicos no están calibrados.
* **El SQL no se ejecutó contra Azure SQL** (no tengo acceso): la migración y las consultas siguen T‑SQL estándar pero conviene probarlas.
* No desplegué en Azure; las pruebas cubren la lógica, no la infraestructura.

## Límites que hay que decir en voz alta
* **Los datos simulados no son mediciones.** Son plausibles y calibrados, pero no tienen valor científico; cada mensaje y cada tarjeta lo declaran.
* **El clima no mejoró el pronóstico de casos** en el cuaderno. La estación **no hace más preciso el modelo**; mide el ambiente y arma el dato que faltaba.
* El **índice ambiental** (40 % idoneidad, 30 % velocidad de maduración del virus, 30 % criaderos) es un criterio fijado a mano, **no validado** contra casos.
  El período de incubación extrínseco usa la ecuación de Focks et al. (1995) como referencia.
* Para que el proyecto tenga impacto real el siguiente paso es **desplegar 2‑3 estaciones reales** junto a la notificación semanal de casos del mismo sitio,
  acumular una temporada y **volver a probar con evidencia local** si el clima aporta. Eso es lo único que puede cambiar la conclusión actual.
