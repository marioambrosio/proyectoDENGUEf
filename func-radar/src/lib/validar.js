'use strict';
const { DEPS } = require('./serie');
const ID = /^[A-Za-z0-9_-]{1,32}$/;

function parsear(evento) {
  let m = evento;
  if (Buffer.isBuffer(m)) m = m.toString('utf8');
  if (typeof m === 'string') m = JSON.parse(m);
  return m;
}
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const opc = (x, a, b) => x == null || (num(x) && x >= a && x <= b);       // campo opcional: ausente/null o numero dentro del rango

function validarComun(m) {
  if (!m || typeof m !== 'object') return 'no es un objeto';
  if (typeof m.deviceId !== 'string' || !ID.test(m.deviceId)) return 'deviceId invalido';
  if (!DEPS.includes(m.departamento)) return 'departamento desconocido';
  return null;
}
// Devuelve null si es valido, o el motivo del rechazo. Acepta los mensajes v1 (solo temp/hum) y v2 (estacion completa).
function validarSensor(m) {
  const e = validarComun(m); if (e) return e;
  const t = new Date(m.ts).getTime();
  if (!Number.isFinite(t)) return 'ts invalido';
  if (t > Date.now() + 86400000) return 'ts en el futuro';
  if (t < Date.now() - 30 * 86400000) return 'ts demasiado antiguo';
  if (!num(m.seq)) return 'seq invalido';
  if (!num(m.temp) || m.temp < -10 || m.temp > 55) return 'temp fuera de lo plausible';
  if (!num(m.hum) || m.hum < 0 || m.hum > 100) return 'hum fuera de lo plausible';
  if (!opc(m.lluvia, 0, 200)) return 'lluvia del intervalo fuera de lo plausible (0-200 mm)';
  if (!opc(m.pres, 400, 1100)) return 'presion fuera de lo plausible';
  if (!opc(m.viento, 0, 60)) return 'viento fuera de lo plausible';
  if (!opc(m.rafaga, 0, 90)) return 'rafaga fuera de lo plausible';
  if (!opc(m.dir, 0, 359)) return 'direccion del viento invalida';
  if (!opc(m.lux, 0, 200000)) return 'lux fuera de lo plausible';
  if (!opc(m.uv, 0, 16)) return 'uv fuera de lo plausible';
  if (!opc(m.tagua, -5, 60)) return 'temperatura del agua fuera de lo plausible';
  if (!opc(m.bat, 2.5, 4.5)) return 'bateria fuera de lo plausible';
  if (m.intervalo != null && (!num(m.intervalo) || m.intervalo < 5 || m.intervalo > 7200)) return 'intervalo invalido';
  if (m.municipio != null && (typeof m.municipio !== 'string' || m.municipio.length > 60)) return 'municipio invalido';
  return null;
}
/** Controles de calidad que NO rechazan el dato pero lo marcan (bits): 1 rafaga<viento, 2 salto de temperatura, 4 humedad saturada con T>35, 8 atascado */
function calidadFlags(m, previa) {
  let f = 0;
  if (m.rafaga != null && m.viento != null && m.rafaga + 0.05 < m.viento) f |= 1;
  if (previa && Math.abs(m.temp - previa.temp) > 8 && Math.abs(new Date(m.ts) - new Date(previa.ts)) < 600000) f |= 2;
  if (m.hum >= 99.9 && m.temp > 35) f |= 4;
  return f;
}
function validarCasos(m) {
  const e = validarComun(m); if (e) return e;
  if (!Number.isInteger(m.casos) || m.casos < 0 || m.casos > 1e6) return 'casos debe ser un entero >= 0';
  if (m.fecha != null && !/^\d{4}-\d{2}-\d{2}$/.test(m.fecha)) return 'fecha invalida (AAAA-MM-DD)';
  return null;
}
module.exports = { parsear, validarSensor, validarCasos, validarComun, calidadFlags };
