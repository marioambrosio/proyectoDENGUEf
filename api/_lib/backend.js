'use strict';
/** Backend compartido para las Serverless Functions de Vercel.
 *  Si SQL_SERVER / SQL_DATABASE / SQL_USER / SQL_PASSWORD estan definidos, consulta SQL Server.
 *  Si no hay BD configurada, sirve los casos 2026 (casos_2026.json) y la red simulada (EstacionSim). */

const E = require('../../func-radar/src/lib/engine');
const Sim = require('../../func-radar/src/lib/estacion_sim');
const A = require('../../func-radar/src/lib/ambiente');
const base = require('../../func-radar/src/lib/datos_base.json');
const perfilesBase = require('../../func-radar/src/lib/perfiles.json');
const casos2026 = require('./casos_2026.json');

E.init(base);
const DEPS = Object.keys(base.series);
const PERF = Object.fromEntries(DEPS.map((d) => [d, Sim.perfil(perfilesBase, d)]));
const INTERVALO_S = 300;
const UMBRAL_ONLINE_S = 120;

const hasSql = () => Boolean(
  process.env.SQL_SERVER &&
  process.env.SQL_DATABASE &&
  process.env.SQL_USER &&
  process.env.SQL_PASSWORD
);

let sqlMod;
let poolPromise;
function getSql() {
  if (!sqlMod) sqlMod = require('mssql');
  return sqlMod;
}

function getPool() {
  const sql = getSql();
  if (!poolPromise) {
    const pool = new sql.ConnectionPool({
      server: process.env.SQL_SERVER,
      database: process.env.SQL_DATABASE,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      options: {
        encrypt: true,
        trustServerCertificate: process.env.SQL_TRUST_CERT === 'true'
      },
      pool: { max: 4, min: 0, idleTimeoutMillis: 30000 },
      connectionTimeout: 15000,
      requestTimeout: 15000
    });
    pool.on('error', () => { poolPromise = undefined; });
    poolPromise = pool.connect().catch((err) => { poolPromise = undefined; throw err; });
  }
  return poolPromise;
}

async function resetPool() {
  const p = poolPromise;
  poolPromise = undefined;
  if (p) {
    try { (await p).close(); } catch (e) { /* ya estaba caido */ }
  }
}

const enLinea = (edadS, intervaloS) => edadS <= Math.max(UMBRAL_ONLINE_S, 3 * (intervaloS || 30));
const limpiar = (fila) => Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
const idDe = (dep) => 'SIM-' + dep.normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();

function corsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Api-Key');
  res.setHeader('Cache-Control', 'no-store');
}

function wrap(fn) {
  return async (req, res) => {
    corsHeaders(res);
    if (req.method === 'OPTIONS') return res.status(200).end();
    try {
      await fn(req, res);
    } catch (err) {
      await resetPool();
      console.error(`${req.url}: ${err.message}`);
      res.status(500).json({ error: 'No se pudo completar la consulta' });
    }
  };
}

// ── Helpers de simulacion determinista (cuando no hay SQL) ───────────────

function simSlotSeg(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / INTERVALO_S) * INTERVALO_S;
}

function simLectura(dep, tsSeg) {
  const P = PERF[dep];
  const l = Sim.lectura(P, tsSeg, INTERVALO_S);
  const rssi = -50 - (Math.abs(P.seed) % 24) - ((Math.floor(tsSeg / INTERVALO_S)) % 4);
  return {
    tipo: 'sensor',
    deviceId: idDe(dep),
    departamento: dep,
    municipio: P.municipio,
    seq: Math.floor(tsSeg / INTERVALO_S),
    ts: new Date(tsSeg * 1000).toISOString(),
    ...l,
    idoneidad: +A.idoneidad(l.temp, l.hum, NaN).toFixed(1),
    sim: true,
    rssi,
    intervalo: INTERVALO_S,
    fw: 'sim-vercel',
    real: '',
    calidad: 'ok'
  };
}

function simSerieHoras(dep, horas) {
  const P = PERF[dep];
  const fin = Math.floor(Date.now() / 1000 / 3600) * 3600;
  const ini = fin - horas * 3600;
  const datos = [];
  for (let h = ini + 3600; h <= fin; h += 3600) {
    const a = Sim.lectura(P, h - 2700, 1800);
    const b = Sim.lectura(P, h - 900, 1800);
    const temp = +((a.temp + b.temp) / 2).toFixed(1);
    const hum = +((a.hum + b.hum) / 2).toFixed(1);
    const pres = +((a.pres + b.pres) / 2).toFixed(1);
    const lluvia = +(a.lluvia + b.lluvia).toFixed(1);
    const viento = +((a.viento + b.viento) / 2).toFixed(1);
    const rafaga = +Math.max(a.rafaga, b.rafaga).toFixed(1);
    const lux = Math.round((a.lux + b.lux) / 2);
    const tagua = +((a.tagua + b.tagua) / 2).toFixed(1);
    datos.push({
      hora: new Date(h * 1000).toISOString(),
      temp,
      tmin: +Math.min(a.temp, b.temp).toFixed(1),
      tmax: +Math.max(a.temp, b.temp).toFixed(1),
      hum,
      pres,
      lluvia,
      viento,
      rafaga,
      lux,
      tagua,
      idoneidad: +A.idoneidad(temp, hum, NaN).toFixed(1)
    });
  }
  return { deviceId: idDe(dep), horas, datos };
}

function simEstacion(dep) {
  const P = PERF[dep];
  const ts = simSlotSeg();
  const lectura = simLectura(dep, ts);
  let tmin = 99, tmax = -99, tsum = 0, hsum = 0, rafmax = 0, n = 0;
  for (let t = ts - 86400 + 1800; t <= ts; t += 1800) {
    const l = Sim.lectura(P, t, 1800);
    tmin = Math.min(tmin, l.temp);
    tmax = Math.max(tmax, l.temp);
    tsum += l.temp;
    hsum += l.hum;
    rafmax = Math.max(rafmax, l.rafaga);
    n++;
  }
  const tmed = tsum / n;
  const hmed = hsum / n;
  const l24 = +Sim.lluviaIntervalo(P, ts - 86400, ts).toFixed(1);
  const l7 = +Sim.lluviaIntervalo(P, ts - 7 * 86400, ts).toFixed(1);
  const l14 = +Sim.lluviaIntervalo(P, ts - 14 * 86400, ts).toFixed(1);
  const p3 = Sim.lectura(P, ts - 3 * 3600, INTERVALO_S).pres;
  const t6 = Sim.lectura(P, ts - 6 * 3600, INTERVALO_S).temp;
  const indices = A.resumen({ tmed24: tmed, hum24: hmed, lluvia7d: l7, lluvia14d: l14 });
  const alertas = A.alertas(lectura, { lluvia24h: l24, dropT6h: +(t6 - lectura.temp).toFixed(1), atascado: false })
    .map((a) => ({ ...a, ts: lectura.ts }));
  const edadS = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  return {
    online: enLinea(edadS, INTERVALO_S),
    edadSegundos: edadS,
    lectura,
    resumen: {
      lluvia24h: l24,
      lluvia7d: l7,
      lluvia14d: l14,
      tmed24: +tmed.toFixed(1),
      tmin24: +tmin.toFixed(1),
      tmax24: +tmax.toFixed(1),
      hum24: +hmed.toFixed(1),
      rafagaMax24: +rafmax.toFixed(1),
      lecturas24h: 288,
      presionTendencia3h: +(lectura.pres - p3).toFixed(1),
      rocio: A.rocio(+lectura.temp, +lectura.hum),
      sensacion: A.indiceCalor(+lectura.temp, +lectura.hum)
    },
    indices,
    alertas
  };
}

function simPronosticos() {
  const S = JSON.parse(JSON.stringify(base.series));
  for (const row of casos2026) {
    if (S[row.departamento]) E.ingest(S[row.departamento], row, DEPS);
  }
  return DEPS.map((dep) => {
    const f = E.forecast(S[dep]);
    return {
      departamento: dep,
      origen: f.origen,
      objetivo: f.objetivo,
      casos: f.casos,
      lo: f.lo,
      hi: f.hi,
      nivel: f.nivel,
      prob: f.prob,
      calculadoEn: new Date().toISOString()
    };
  });
}

// ── SQL compartidas ─────────────────────────────────────────────────────

const COLS = `DeviceId AS deviceId, Departamento AS departamento, Municipio AS municipio, Seq AS seq, Ts AS ts, TempC AS temp, HumPct AS hum, LluviaMm AS lluvia, PresHpa AS pres, VientoMs AS viento, RafagaMs AS rafaga,
              VientoDir AS dir, Lux AS lux, UvIndex AS uv, TAguaC AS tagua, BatV AS bat, Idoneidad AS idoneidad, Simulado AS sim, Rssi AS rssi, IntervaloS AS intervalo, Fw AS fw, Fuentes AS real, Calidad AS calidad,
              DATEDIFF(SECOND, RecibidoEn, SYSUTCDATETIME()) AS edadS`;
const ELEGIR = `ORDER BY CASE WHEN Simulado = 0 AND Ts > DATEADD(HOUR, -48, SYSUTCDATETIME()) THEN 0 ELSE 1 END, Ts DESC, Id DESC`;

module.exports = {
  A,
  DEPS,
  INTERVALO_S,
  COLS,
  ELEGIR,
  casos2026,
  hasSql,
  getSql,
  getPool,
  wrap,
  enLinea,
  limpiar,
  simSlotSeg,
  simLectura,
  simSerieHoras,
  simEstacion,
  simPronosticos
};
