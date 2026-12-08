'use strict';
// Misma formula que el dashboard: funcion termica de Briere + humedad (+ lluvia si el nodo la mide).
const clip = (x, a, b) => Math.min(Math.max(x, a), b);
const briere = (T, a = 17.8, b = 34.5) => (T <= a || T >= b ? 0 : T * (T - a) * Math.sqrt(b - T) / (29 * (29 - a) * Math.sqrt(b - 29)));
function idoneidad(T, H, P) {
  const hum = clip((H - 40) / 30, 0, 1);
  const f = Number.isFinite(P) ? 0.6 * hum + 0.4 * clip(P / 25, 0, 1) : hum;
  return 100 * briere(T) * f;
}
module.exports = { idoneidad, briere };
