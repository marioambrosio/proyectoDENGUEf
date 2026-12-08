'use strict';
// Mensajes nube-a-dispositivo (C2D): la Function le dice al ESP el nivel de riesgo de su departamento.
const crypto = require('crypto');

function parseConn(cs) {
  return Object.fromEntries(cs.split(';').filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }));
}
function sas(host, key, skn, ttl = 3600) {
  const se = Math.floor(Date.now() / 1000) + ttl, uri = encodeURIComponent(host);
  const sig = crypto.createHmac('sha256', Buffer.from(key, 'base64')).update(uri + '\n' + se).digest('base64');
  return `SharedAccessSignature sr=${uri}&sig=${encodeURIComponent(sig)}&se=${se}&skn=${skn}`;
}
// Mensaje corto: el ESP tiene poca memoria
function cargaRiesgo(dep, f) {
  return { tipo: 'riesgo', dep, nivel: f.nivel, prob: +f.prob.toFixed(2), casos: Math.round(f.casos), obj: f.objetivo };
}
async function enviarRiesgo(deviceId, dep, f) {
  const cs = process.env.IOTHUB_SERVICE_CONNECTION;
  if (!cs) throw new Error('Falta IOTHUB_SERVICE_CONNECTION');
  const c = parseConn(cs);
  const res = await fetch(`https://${c.HostName}/devices/${encodeURIComponent(deviceId)}/messages/devicebound?api-version=2021-04-12`, {
    method: 'POST',
    headers: { Authorization: sas(c.HostName, c.SharedAccessKey, c.SharedAccessKeyName), 'Content-Type': 'application/json' },
    body: JSON.stringify(cargaRiesgo(dep, f))
  });
  if (!res.ok) throw new Error(`IoT Hub respondio ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
module.exports = { parseConn, sas, cargaRiesgo, enviarRiesgo };
