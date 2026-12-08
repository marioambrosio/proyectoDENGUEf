'use strict';
// Lambda: rutas HTTP equivalentes a las de Azure Functions api.js
// Disparada por API Gateway HTTP (payload format 2.0)
// Variables de entorno: SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD
// APIGW_WS_ENDPOINT (p. ej. https://xxxx.execute-api.us-east-1.amazonaws.com/prod)
// APIGW_WS_TABLE   (nombre de la tabla DynamoDB de conexiones WebSocket)

const { sql, getPool, resetPool } = require('../lib/db');
const { DEPS } = require('../lib/serie');
const { recalcularPronosticos } = require('../lib/pronosticos');
const A = require('../lib/ambiente');
const { publicarWS } = require('../lib/ws');

const UMBRAL_ONLINE_S = 120;
const enLinea = (edadS, intervaloS) => edadS <= Math.max(UMBRAL_ONLINE_S, 3 * (intervaloS || 30));
const limpiar = (fila) => Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,X-Api-Key',
  'Cache-Control': 'no-store'
};

function respuesta(status, cuerpo) {
  return { statusCode: status, headers: CORS, body: JSON.stringify(cuerpo) };
}

// API Gateway HTTP payload v2.0: routeKey = "GET /ruta"
const RUTAS = {};
function ruta(route, fn) { RUTAS[route] = fn; }

// ── Rutas ─────────────────────────────────────────────────────────────

// WebSocket: devuelve URL de conexion al tablero
// En AWS usamos API Gateway WebSocket directamente: el tablero se conecta a wss://
ruta('GET /negotiate', async () => {
  const wsUrl = process.env.APIGW_WS_URL;
  if (!wsUrl) return respuesta(503, { error: 'WebSocket no configurado' });
  return respuesta(200, { url: wsUrl });
});

ruta('GET /semanas', async (ev) => {
  const desde = (ev.queryStringParameters || {}).desde || '2000-01-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) return respuesta(400, { error: 'desde debe ser AAAA-MM-DD' });
  const pool = await getPool();
  const r = await pool.request().input('d', sql.VarChar(10), desde)
    .query(`SELECT Departamento AS departamento, CONVERT(varchar(10), Fecha, 23) AS fecha, Casos AS casos, DeviceId AS dispositivo, Aviso AS aviso
            FROM dbo.CasosSemanales WHERE Fecha > CONVERT(date, @d) ORDER BY Fecha, Departamento`);
  return respuesta(200, { total: r.recordset.length, datos: r.recordset });
});

const COLS = `DeviceId AS deviceId, Departamento AS departamento, Municipio AS municipio, Seq AS seq, Ts AS ts, TempC AS temp, HumPct AS hum, LluviaMm AS lluvia, PresHpa AS pres, VientoMs AS viento, RafagaMs AS rafaga,
              VientoDir AS dir, Lux AS lux, UvIndex AS uv, TAguaC AS tagua, BatV AS bat, Idoneidad AS idoneidad, Simulado AS sim, Rssi AS rssi, IntervaloS AS intervalo, Fw AS fw, Fuentes AS real, Calidad AS calidad,
              DATEDIFF(SECOND, RecibidoEn, SYSUTCDATETIME()) AS edadS`;
const ELEGIR = `ORDER BY CASE WHEN Simulado = 0 AND Ts > DATEADD(HOUR, -48, SYSUTCDATETIME()) THEN 0 ELSE 1 END, Ts DESC, Id DESC`;

ruta('GET /sensor-ultimo', async (ev) => {
  const dep = (ev.queryStringParameters || {}).departamento;
  if (dep && !DEPS.includes(dep)) return respuesta(400, { error: 'departamento desconocido' });
  const pool = await getPool();
  const r = await pool.request().input('d', sql.NVarChar(20), dep || null)
    .query(`SELECT TOP 1 ${COLS} FROM dbo.Sensores WHERE (@d IS NULL OR Departamento = @d) ${ELEGIR}`);
  const f = r.recordset[0];
  if (!f) return respuesta(200, { online: false, lectura: null });
  const { edadS, ...lectura } = f;
  return respuesta(200, { online: enLinea(edadS, lectura.intervalo), edadSegundos: edadS, lectura: { ...limpiar(lectura), tipo: 'sensor' } });
});

ruta('GET /estacion', async (ev) => {
  const dep = (ev.queryStringParameters || {}).departamento;
  if (!DEPS.includes(dep)) return respuesta(400, { error: 'departamento requerido y valido' });
  const pool = await getPool();
  const u = await pool.request().input('d', sql.NVarChar(20), dep).query(`SELECT TOP 1 ${COLS} FROM dbo.Sensores WHERE Departamento = @d ${ELEGIR}`);
  const f = u.recordset[0]; if (!f) return respuesta(200, { online: false, lectura: null });
  const { edadS, ...lectura } = f;
  const g = await pool.request().input('v', sql.NVarChar(32), lectura.deviceId).input('d', sql.NVarChar(20), dep).query(`
    SELECT SUM(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN LluviaMm END) AS l24, SUM(CASE WHEN Ts > DATEADD(DAY, -7, SYSUTCDATETIME()) THEN LluviaMm END) AS l7, SUM(LluviaMm) AS l14,
           MIN(Ts) AS primero, AVG(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN CAST(TempC AS FLOAT) END) AS tmed, MIN(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN TempC END) AS tmin,
           MAX(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN TempC END) AS tmax, AVG(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN CAST(HumPct AS FLOAT) END) AS hmed,
           MAX(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN RafagaMs END) AS rafmax, COUNT(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN 1 END) AS n24
    FROM dbo.Sensores WHERE DeviceId = @v AND Ts > DATEADD(DAY, -14, SYSUTCDATETIME());
    SELECT TOP 1 PresHpa AS p FROM dbo.Sensores WHERE DeviceId = @v AND Ts <= DATEADD(HOUR, -3, SYSUTCDATETIME()) AND PresHpa IS NOT NULL ORDER BY Ts DESC;
    SELECT TOP 10 Tipo AS tipo, Severidad AS severidad, Mensaje AS mensaje, Ts AS ts FROM dbo.Alertas WHERE Departamento = @d AND Ts > DATEADD(HOUR, -48, SYSUTCDATETIME()) ORDER BY Ts DESC;`);
  const a = g.recordsets[0][0] || {}, p3 = (g.recordsets[1] || [])[0], dias = a.primero ? Math.min(14, (Date.now() - new Date(a.primero)) / 86400000) : 0;
  const l7 = dias >= 1 ? (a.l7 || 0) * 7 / Math.min(7, dias) : null, l14 = dias >= 1 ? (a.l14 || 0) * 14 / Math.min(14, dias) : null;
  const res = a.tmed != null ? A.resumen({ tmed24: a.tmed, hum24: a.hmed, lluvia7d: l7 == null ? NaN : l7, lluvia14d: l14 == null ? NaN : l14 }) : null;
  return respuesta(200, { online: enLinea(edadS, lectura.intervalo), edadSegundos: edadS, lectura: { ...limpiar(lectura), tipo: 'sensor' },
    resumen: { lluvia24h: a.l24 || 0, lluvia7d: l7, lluvia14d: l14, tmed24: a.tmed, tmin24: a.tmin, tmax24: a.tmax, hum24: a.hmed, rafagaMax24: a.rafmax, lecturas24h: a.n24,
               presionTendencia3h: p3 && lectura.pres != null ? +(lectura.pres - p3.p).toFixed(1) : null, rocio: A.rocio(+lectura.temp, +lectura.hum), sensacion: A.indiceCalor(+lectura.temp, +lectura.hum) },
    indices: res, alertas: g.recordsets[2].map(limpiar) });
});

ruta('GET /sensor-serie', async (ev) => {
  const q = ev.queryStringParameters || {};
  const dep = q.departamento, horas = Math.min(Math.max(parseInt(q.horas || '48', 10) || 48, 1), 720);
  if (!DEPS.includes(dep)) return respuesta(400, { error: 'departamento requerido y valido' });
  const pool = await getPool();
  const r = await pool.request().input('d', sql.NVarChar(20), dep).input('h', sql.Int, horas).query(`SELECT TOP 1 DeviceId AS v FROM dbo.Sensores WHERE Departamento = @d ${ELEGIR}`);
  const dev = (r.recordset[0] || {}).v; if (!dev) return respuesta(200, { deviceId: null, datos: [] });
  const s = await pool.request().input('v', sql.NVarChar(32), dev).input('h', sql.Int, horas).query(`
    SELECT Hora AS hora, TempMed AS temp, TempMin AS tmin, TempMax AS tmax, HumMed AS hum, PresMed AS pres, LluviaMm AS lluvia, VientoMed AS viento, RafagaMax AS rafaga, LuxMed AS lux, TAguaMed AS tagua, IdonMed AS idoneidad FROM dbo.SensoresHora
      WHERE DeviceId = @v AND Hora > DATEADD(HOUR, -@h, SYSUTCDATETIME()) AND Hora < DATEADD(HOUR, DATEDIFF(HOUR, 0, SYSUTCDATETIME()) - 3, 0)
    UNION ALL
    SELECT DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0), AVG(CAST(TempC AS FLOAT)), MIN(TempC), MAX(TempC), AVG(CAST(HumPct AS FLOAT)), AVG(CAST(PresHpa AS FLOAT)), SUM(LluviaMm), AVG(CAST(VientoMs AS FLOAT)), MAX(RafagaMs), AVG(CAST(Lux AS FLOAT)), AVG(CAST(TAguaC AS FLOAT)), AVG(CAST(Idoneidad AS FLOAT))
      FROM dbo.Sensores WHERE DeviceId = @v AND Ts >= DATEADD(HOUR, DATEDIFF(HOUR, 0, SYSUTCDATETIME()) - 3, 0) GROUP BY DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0)
    ORDER BY hora`);
  return respuesta(200, { deviceId: dev, horas, datos: s.recordset.map(limpiar) });
});

ruta('GET /estaciones', async () => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT x.DeviceId AS deviceId, x.Departamento AS departamento, x.Municipio AS municipio, x.Simulado AS sim, x.BatV AS bat, x.Rssi AS rssi, x.Fw AS fw, x.Fuentes AS real, x.IntervaloS AS intervalo, x.Ts AS ts,
           DATEDIFF(SECOND, x.RecibidoEn, SYSUTCDATETIME()) AS edadS, y.n24 AS lecturas24h
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY DeviceId ORDER BY Ts DESC, Id DESC) AS rn FROM dbo.Sensores WHERE Ts > DATEADD(DAY, -7, SYSUTCDATETIME())) x
    JOIN (SELECT DeviceId, COUNT(*) AS n24 FROM dbo.Sensores WHERE Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) GROUP BY DeviceId) y ON y.DeviceId = x.DeviceId WHERE x.rn = 1 ORDER BY x.Departamento, x.DeviceId`);
  const datos = r.recordset.map((f) => { const esperadas = Math.round(86400 / (f.intervalo || 30)); return { ...limpiar(f), online: enLinea(f.edadS, f.intervalo), completitud24h: Math.min(1, +(f.lecturas24h / esperadas).toFixed(2)) }; });
  return respuesta(200, { total: datos.length, datos });
});

ruta('GET /alertas', async (ev) => {
  const horas = Math.min(Math.max(parseInt((ev.queryStringParameters || {}).horas || '72', 10) || 72, 1), 720);
  const pool = await getPool();
  const r = await pool.request().input('h', sql.Int, horas).query(`SELECT TOP 100 Departamento AS departamento, DeviceId AS deviceId, Tipo AS tipo, Severidad AS severidad, Mensaje AS mensaje, Ts AS ts FROM dbo.Alertas WHERE Ts > DATEADD(HOUR, -@h, SYSUTCDATETIME()) ORDER BY Ts DESC`);
  return respuesta(200, { total: r.recordset.length, datos: r.recordset.map(limpiar) });
});

ruta('GET /pronosticos', async () => {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT Departamento AS departamento, CONVERT(varchar(10), Origen, 23) AS origen, CONVERT(varchar(10), Objetivo, 23) AS objetivo,
           CasosEsperados AS casos, Lo80 AS lo, Hi80 AS hi, Nivel AS nivel, ProbBrote AS prob, CalculadoEn AS calculadoEn
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY Departamento ORDER BY Id DESC) AS rn FROM dbo.Pronosticos) x WHERE rn = 1 ORDER BY Departamento`);
  return respuesta(200, { datos: r.recordset.map(limpiar) });
});

ruta('POST /recalcular-pronosticos', async (_ev, context) => {
  const pool = await getPool();
  const total = await recalcularPronosticos(pool, sql, context);
  return respuesta(200, { total, mensaje: total ? 'Pronosticos calculados' : 'No habia semanas nuevas que pronosticar' });
});

// ── Handler principal ──────────────────────────────────────────────────
exports.handler = async (event) => {
  // API Gateway HTTP payload v2.0 (rawPath incluye el stage, p. ej. /api/semanas)
  const method = event.requestContext?.http?.method || 'GET';
  const raw    = event.rawPath || '/';
  const stage  = event.requestContext?.stage;
  const path   = (stage && stage !== '$default' && (raw === '/' + stage || raw.startsWith('/' + stage + '/')))
    ? (raw.slice(stage.length + 1) || '/')
    : (raw.replace(/^\/api(?=\/|$)/, '') || '/');
  const key    = `${method} ${path}`;

  // OPTIONS para CORS preflight
  if (method === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };

  const fn = RUTAS[key];
  if (!fn) return respuesta(404, { error: `Ruta ${key} no existe` });

  try {
    return await fn(event);
  } catch (err) {
    await resetPool();
    console.error(`${key}: ${err.message}`);
    return respuesta(500, { error: 'No se pudo completar la consulta' });
  }
};
