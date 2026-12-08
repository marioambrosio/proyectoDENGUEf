'use strict';
// MODO DEMO EN LA NUBE: si SIMULAR_RED=1, cada 5 min genera una lectura realista para las 7 estaciones virtuales (una por departamento)
// y la procesa igual que un mensaje del IoT Hub. Los mensajes llevan sim:true y deviceId "SIM-..." para no confundirlos con estaciones reales.
const { app } = require('@azure/functions');
const { WebPubSubServiceClient } = require('@azure/web-pubsub');
const { getPool, resetPool } = require('../lib/db');
const { procesarLote } = require('../lib/ingesta');
const Sim = require('../lib/estacion_sim');
const base = require('../lib/perfiles.json');

const INTERVALO_S = 300;
let wps;
const getWps = () => (wps = wps || new WebPubSubServiceClient(process.env.WEBPUBSUB_CONNECTION, process.env.WEBPUBSUB_HUB || 'radar'));
const PERFILES = Object.fromEntries(Object.keys(base).map((d) => [d, Sim.perfil(base, d)]));
const idDe = (dep) => 'SIM-' + dep.normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();

function lecturas(ahoraMs) {
  const ts = Math.floor(ahoraMs / 1000 / INTERVALO_S) * INTERVALO_S;                 // alineado a 5 min: reintentos no duplican
  return Object.keys(PERFILES).map((dep) => {
    const L = Sim.lectura(PERFILES[dep], ts, INTERVALO_S);
    return { tipo: 'sensor', v: 2, deviceId: idDe(dep), departamento: dep, municipio: PERFILES[dep].municipio, seq: Math.floor(ts / INTERVALO_S), ts: new Date(ts * 1000).toISOString(), intervalo: INTERVALO_S,
             ...L, sim: true, real: '', fw: 'sim-nube', rssi: -50 - (Math.abs(PERFILES[dep].seed) % 24) - Math.floor(Math.random() * 4), uptime: 0 };
  });
}
app.timer('simularRed', {
  schedule: '0 */5 * * * *',
  handler: async (_t, context) => {
    if (process.env.SIMULAR_RED !== '1') return;
    try {
      const pool = await getPool();
      const n = await procesarLote(pool, lecturas(Date.now()), context, async (o) => { try { await getWps().sendToAll(o); } catch (e) { context.error(`Web PubSub: ${e.message}`); } });
      context.log(`Simulador de red: ${n} estaciones virtuales actualizadas`);
    } catch (err) { await resetPool(); context.error(`simularRed: ${err.message}`); }
  }
});
module.exports = { lecturas };
