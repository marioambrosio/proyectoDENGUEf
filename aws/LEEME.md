# Radar del Dengue — Migración a AWS

## Qué cambia vs Azure

| Azure (antes) | AWS (ahora) | Archivo |
|---|---|---|
| IoT Hub (MQTT) | AWS IoT Core (MQTT) | firmware ESP — pendiente |
| Event Hub → Function `procesarEventos` | IoT Rule → Lambda | `aws/lambda/src/functions/procesarEventos.js` |
| Azure Function `api.js` (HTTP) | Lambda + API Gateway HTTP | `aws/lambda/src/functions/api.js` |
| Azure Function `mantenimiento` (timer) | Lambda + EventBridge Scheduler | `aws/lambda/src/functions/mantenimiento.js` |
| Azure Function `simularRed` (timer) | Lambda + EventBridge Scheduler | `aws/lambda/src/functions/simularRed.js` |
| Web PubSub (WebSocket) | API Gateway WebSocket + DynamoDB | `aws/lambda/src/lib/ws.js` |
| Azure SQL | RDS SQL Server | mismos scripts `sql/` sin cambios |
| Tablero en Azure Static | S3 + CloudFront | `web-radar/` sin cambios; solo editar `config.js` |

## Lo que NO cambió

- Toda la `lib/` del motor: `engine.js`, `ingesta.js`, `serie.js`, `validar.js`, `ambiente.js`, `riesgo.js`, `idoneidad.js`, `estacion_sim.js`
- Los scripts SQL: `00_esquemaSQL.sql`, `01_migracion_estacion.sql`, `02_subir_casos_2026.sql`
- El tablero `index.html` (cero cambios)

## Orden de despliegue

1. Crear RDS SQL Server (Express, db.t3.micro) en VPC privada
2. Correr los 3 scripts SQL en orden
3. `cd aws/infra && .\deploy.ps1 -SqlServer "..." -SqlPassword "..."`
4. Copiar `ApiUrl` del output a `web-radar/config.js`
5. Subir `web-radar/` a S3 + CloudFront (tarea 1)
6. Configurar IoT Core para el ESP (tarea 7, la más compleja)

## Variables de entorno que necesita cada Lambda

| Variable | Qué es |
|---|---|
| SQL_SERVER | Endpoint RDS |
| SQL_DATABASE | Nombre de la base |
| SQL_USER | Usuario SQL |
| SQL_PASSWORD | Contraseña (usar Secrets Manager) |
| SIMULAR_RED | "1" para demo, "0" en producción |
| APIGW_WS_ENDPOINT | URL del API Gateway WebSocket |
| APIGW_WS_TABLE | Tabla DynamoDB de conexiones |
