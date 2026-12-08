'use strict';
// Pruebas locales sin Azure: node test/prueba.js
const assert = require('assert');
const { E, DEPS, base } = require('../src/lib/serie');
const esperado = require('./esperado.json');
const { validarSensor, validarCasos } = require('../src/lib/validar');
const { sas, parseConn, cargaRiesgo } = require('../src/lib/riesgo');
const { idoneidad } = require('../src/lib/idoneidad');
const NIV = ['bajo', 'medio', 'alto'];

// 1) El motor en Node reproduce los pronosticos del cuaderno
for (const e of esperado) {
  const S = JSON.parse(JSON.stringify(base.series[e.departamento])); const f = E.forecast(S);
  assert.strictEqual(f.objetivo, e.semana_objetivo, e.departamento + ' fecha objetivo');
  assert(Math.abs(f.casos - e.casos_esperados_4s) < 0.05, `${e.departamento}: ${f.casos} vs ${e.casos_esperados_4s}`);
  assert(Math.abs(f.prob - e.prob_brote) < 0.002, e.departamento + ' prob');
  assert.strictEqual(NIV[f.nivel], e.nivel_pronosticado, e.departamento + ' nivel');
}
console.log('OK motor: 7 pronosticos coinciden con el cuaderno');

// 2) Semana nueva continua: se acepta; con hueco: se rechaza
const S = JSON.parse(JSON.stringify(base.series.Beni)); const ult = S.fecha.at(-1);
assert(E.ingest(S, { departamento: 'Beni', fecha: E.addDays(ult, 7), casos: 120 }, DEPS).ok);
assert(!E.ingest(S, { departamento: 'Beni', fecha: E.addDays(ult, 28), casos: 90 }, DEPS).ok);
console.log('OK continuidad de semanas');

// 3) Validadores
const s = { tipo: 'sensor', deviceId: 'RADAR-01', departamento: 'La Paz', seq: 1, ts: new Date().toISOString(), temp: 26.5, hum: 70, lluvia: null };
assert.strictEqual(validarSensor(s), null);
assert(validarSensor({ ...s, hum: 140 })); assert(validarSensor({ ...s, departamento: 'Marte' }));
assert.strictEqual(validarCasos({ tipo: 'casos', deviceId: 'RADAR-01', departamento: 'La Paz', casos: 330 }), null);
assert(validarCasos({ tipo: 'casos', deviceId: 'RADAR-01', departamento: 'La Paz', casos: -3 }));
assert(idoneidad(27, 80, NaN) > 50 && idoneidad(10, 80, NaN) === 0);
console.log('OK validadores e indice de idoneidad');

// 4) Firma SAS y carga C2D
const c = parseConn('HostName=h.azure-devices.net;SharedAccessKeyName=service;SharedAccessKey=' + Buffer.from('clave').toString('base64'));
assert(/^SharedAccessSignature sr=h\.azure-devices\.net&sig=.+&se=\d+&skn=service$/.test(sas(c.HostName, c.SharedAccessKey, c.SharedAccessKeyName)));
assert(JSON.stringify(cargaRiesgo('La Paz', { nivel: 2, prob: 0.6234, casos: 330.4, objetivo: '2026-01-25' })).length < 120);
console.log('OK SAS y mensaje C2D');
