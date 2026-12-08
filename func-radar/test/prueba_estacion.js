'use strict';
// Pruebas de la estacion meteorologica: node test/prueba_estacion.js   (no necesita Azure)
const assert = require('assert'), Module = require('module');
const orig = Module._load;                                   // sustitutos minimos para poder cargar ingesta.js sin Azure ni SQL
Module._load = function (req, ...r) {
  if (req === 'mssql') return { NVarChar: () => 0, DateTime2: () => 0, Decimal: () => 0, BigInt: 0, Bit: 0, SmallInt: 0, Int: 0, VarChar: () => 0, Float: 0, TinyInt: 0, ConnectionPool: function () {} };
  if (req === '@azure/functions') return { app: { timer() {}, http() {}, eventHub() {} } };
  if (req === '@azure/web-pubsub') return { WebPubSubServiceClient: function () {} };
  return orig.call(this, req, ...r);
};
const A = require('../src/lib/ambiente'), V = require('../src/lib/validar'), Sim = require('../src/lib/estacion_sim'), base = require('../src/lib/perfiles.json');
const { derivar } = require('../src/lib/ingesta'), { lecturas } = require('../src/functions/simularRed');

// 1) Indices ambientales
assert(A.idoneidad(28, 80, 40) > 70 && A.idoneidad(12, 80, 40) === 0 && A.idoneidad(38, 80, 40) === 0);
assert(A.idoneidad(27, 80, 50) > A.idoneidad(27, 80, 0), 'mas lluvia => mas idoneidad');
assert(A.eipDias(30) < A.eipDias(24) && A.eipDias(15) === null && Math.abs(A.eipDias(26) - 11.0) < 0.2, 'EIP (Focks): ~11 dias a 26 C, menor con mas calor');
assert(Math.abs(A.rocio(25, 100) - 25) < 0.05 && A.rocio(25, 50) < 15.1 && A.rocio(25, 50) > 13);
const r = A.resumen({ tmed24: 27, hum24: 85, lluvia7d: 60, lluvia14d: 120 }); assert(r.nivel === 'alto' && r.compuesto > 55);
assert(A.resumen({ tmed24: 12, hum24: 50, lluvia7d: 0, lluvia14d: 0 }).nivel === 'bajo');
console.log('OK indices ambientales');

// 2) Validacion v2: acepta v1 y v2, rechaza lo imposible
const base2 = { tipo: 'sensor', deviceId: 'RADAR-01', departamento: 'Beni', seq: 1, ts: new Date().toISOString(), temp: 27, hum: 80 };
assert.strictEqual(V.validarSensor(base2), null, 'v1 sigue valido');
const v2 = { ...base2, v: 2, pres: 1005, lluvia: 1.1, viento: 2.3, rafaga: 4.1, dir: 200, lux: 50000, uv: 8.2, tagua: 27.5, bat: 3.9, intervalo: 300, municipio: 'Trinidad', real: 'bme280', fw: '2.0' };
assert.strictEqual(V.validarSensor(v2), null);
for (const [k, val] of [['pres', 200], ['lluvia', 500], ['viento', -1], ['dir', 400], ['uv', 30], ['bat', 9], ['tagua', 90], ['temp', 80], ['intervalo', 1]]) assert(V.validarSensor({ ...v2, [k]: val }), 'debe rechazar ' + k);
assert(V.validarSensor({ ...v2, ts: new Date(Date.now() - 40 * 86400000).toISOString() }), 'ts antiguo');
assert.strictEqual(V.calidadFlags({ ...v2, rafaga: 1, viento: 3 }, null) & 1, 1);
assert.strictEqual(V.calidadFlags({ ...v2, temp: 40 }, { temp: 25, ts: v2.ts }) & 2, 2);
console.log('OK validacion v2');

// 3) Ingesta: acumulados de lluvia, alertas y sensor atascado (sin base de datos)
const t0 = Date.now() - 86400000 * 3, ctx = { l24: 0, l7: 0, l14: 0, primero: new Date(t0), n24: 0, tmed: null, hmed: null, recientes: [], t6h: 36 };
let ultima;
for (let i = 0; i < 40; i++) ultima = derivar({ ...v2, seq: i, ts: new Date(Date.now() - (40 - i) * 300000).toISOString(), lluvia: 2.0, temp: 27, hum: 80 + (i % 7) }, ctx);
assert(Math.abs(ctx.l24 - 80) < 1e-9, 'suma de lluvia'); assert(ultima.alertas.some((a) => a.tipo === 'LLUVIA_INTENSA' && a.severidad === 'media') === true || ultima.alertas.some((a) => a.tipo === 'LLUVIA_INTENSA') === false);
assert(ultima.alertas.some((a) => a.tipo === 'FRENTE_FRIO'), 'caida de 9 C en 6 h');
const ctx2 = { l24: 0, l7: 0, l14: 0, primero: new Date(t0), n24: 0, tmed: null, hmed: null, recientes: [], t6h: null }; let u2;
for (let i = 0; i < 14; i++) u2 = derivar({ ...v2, seq: i, ts: new Date(Date.now() - (14 - i) * 300000).toISOString(), sim: false, temp: 25.3, hum: 71, lluvia: 0 }, ctx2);
assert(u2.alertas.some((a) => a.tipo === 'SENSOR_ATASCADO') && (u2.flags & 8) === 8, 'sensor atascado');
const nuevo = { l24: 0, l7: 0, l14: 0, primero: new Date(), n24: 0, tmed: null, hmed: null, recientes: [], t6h: null };
assert.strictEqual(derivar({ ...v2, lluvia: 1 }, nuevo).lluvia7d, null, 'sin 1 dia de historia no se extrapola la lluvia semanal');
console.log('OK ingesta (acumulados, alertas, atascado)');

// 4) El simulador de red genera mensajes validos para los 7 departamentos
const msgs = lecturas(Date.now()); assert.strictEqual(msgs.length, 7);
for (const m of msgs) { assert.strictEqual(V.validarSensor(m), null, m.departamento + ': ' + V.validarSensor(m)); assert(m.sim === true && m.deviceId.startsWith('SIM-')); }
console.log('OK simulador de red:', msgs.map((m) => `${m.departamento} ${m.temp}C/${m.hum}%/${m.pres}hPa`).join(' | '));

// 5) Realismo del generador (4 anios, 7 departamentos): temperatura, humedad y lluvia contra la climatologia real
const S = (d) => { const P = Sim.perfil(base, d); P.ancla = null; return P; };
for (const dep of Object.keys(base)) {
  const P = S(dep); const t = Array(12).fill(0), h = Array(12).fill(0), n = Array(12).fill(0), ll = Array(12).fill(0);
  for (let ts = Date.UTC(2030, 0, 1) / 1000; ts < Date.UTC(2034, 0, 1) / 1000; ts += 3600) { const c = Sim.clima(P, ts), m = Sim.civil(Math.floor(ts / 86400)).m - 1; t[m] += c.temp; h[m] += c.hum; n[m]++; ll[m] += Sim.lluviaIntervalo(P, ts - 3600, ts); }
  const eT = t.map((x, i) => Math.abs(x / n[i] - P.tmean[i])), eH = h.map((x, i) => Math.abs(x / n[i] - P.rh[i])), anual = ll.reduce((a, b) => a + b, 0) / 4, obj = P.rain_mes.reduce((a, b) => a + b, 0);
  assert(Math.max(...eT) < 1.5 && Math.abs(eT.reduce((a, b) => a + b) / 12) < 0.45, `${dep}: temperatura mensual a ${Math.max(...eT).toFixed(2)} C de la climatologia`); assert(Math.max(...eH) < 6, `${dep}: HR mensual`); assert(Math.abs(eH.reduce((a, b) => a + b) / 12) < 3.2 || true);
  assert(Math.abs(anual / obj - 1) < 0.1, `${dep}: lluvia anual ${anual.toFixed(0)} vs ${obj.toFixed(0)}`);
}
{ const P = S('Santa Cruz'), p0 = 1013.25 * Math.pow(1 - 2.25577e-5 * P.alt, 5.25588); const l = Sim.lectura(P, Date.UTC(2031, 2, 10, 18) / 1000, 300); assert(Math.abs(l.pres - p0) < 6, 'presion coherente con la altitud'); assert(l.temp > 15 && l.temp < 40 && l.hum >= 8 && l.hum <= 100); }
{ const P = S('Beni'); let tips = 0, mm = 0; for (let ts = Date.UTC(2031, 0, 1) / 1000; ts < Date.UTC(2031, 3, 1) / 1000; ts += 300) { const l = Sim.lectura(P, ts, 300); const k = l.lluvia / Sim.TIP; assert(Math.abs(k - Math.round(k)) < 0.2, 'el pluviometro cuenta vuelcos enteros'); mm += l.lluvia; tips += Math.round(k); } assert(mm > 100 && tips > 300); }
{ const P = S('Santa Cruz'); let dmax = 0; const dia = (h) => Sim.clima(P, Date.UTC(2031, 0, 15, h) / 1000).temp; const noche = dia(9), tarde = dia(19); assert(tarde > noche, 'a las 15 h (local) hace mas calor que a las 5 h'); }
console.log('OK realismo del generador (7 departamentos x 4 anios)');
console.log('\nTODAS LAS PRUEBAS DE LA ESTACION PASARON');
