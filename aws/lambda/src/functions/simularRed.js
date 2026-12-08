'use strict';
// Lambda: modo demo - genera lecturas simuladas cada 5 min si SIMULAR_RED=1
// Disparada por EventBridge Scheduler (cron: 0/5 * * * ? *)
// Variables de entorno: SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD, SIMULAR_RED
//                       APIGW_WS_ENDPOINT, APIGW_WS_TABLE

const { getPool, resetPool } = require('../lib/db');
const { procesarLote } = require('../lib/ingesta');
const { publicarWS } = require('../lib/ws');
const Sim = require('../lib/estacion_sim');
const base = require('../lib/perfiles.json');

const INTERVALO_S = 300;
const PERFILES = Object.fromEntries(Object.keys(base).map((d) => [d, Sim.perfil(base, d)]));
const idDe = (dep) => 'SIM-' + dep.normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();

function lecturas(ahoraMs) {
  const ts = Math.floor(ahoraMs / 1000 / INTERVALO_S) * INTERVALO_S;
  return Object.keys(PERFILES).map((dep) => {
    const L = Sim.lectura(PERFILES[dep], ts, INTERVALO_S);
    return { tipo: 'sensor', v: 2, deviceId: idDe(dep), departamento: dep, municipio: PERFILES[dep].municipio,
             seq: Math.floor(ts / INTERVALO_S), ts: new Date(ts * 1000).toISOString(), intervalo: INTERVALO_S,
             ...L, sim: true, real: '', fw: 'sim-nube', rssi: -50 - (Math.abs(PERFILES[dep].seed) % 24), uptime: 0 };
  });
}

exports.handler = async () => {
  if (process.env.SIMULAR_RED !== '1') return { ok: true, msg: 'simulador desactivado' };
  try {
    const pool = await getPool();
    const n = await procesarLote(pool, lecturas(Date.now()), console, publicarWS);
    console.log(`Simulador de red: ${n} estaciones virtuales actualizadas`);
    return { ok: true };
  } catch (err) {
    await resetPool();
    console.error(`simularRed: ${err.message}`);
    throw err;
  }
};

module.exports.lecturas = lecturas;
