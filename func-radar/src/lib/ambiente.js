'use strict';
/* Indices ambientales de la estacion (se usa tal cual en la Function y en el tablero).
   IMPORTANTE: son indicadores DESCRIPTIVOS de condiciones favorables para Aedes aegypti; no predicen casos
   (en el cuaderno la ablacion mostro que el clima no mejora el pronostico a 4 semanas). */
(function (root) {
  const clip = (x, a, b) => Math.min(Math.max(x, a), b);
  const briere = (T, a = 17.8, b = 34.5) => (T <= a || T >= b ? 0 : T * (T - a) * Math.sqrt(b - T) / (29 * (29 - a) * Math.sqrt(b - 29)));
  /** Idoneidad 0-100: funcion termica de Briere x (humedad + lluvia acumulada de 7 dias). P7 en mm/semana (misma escala que el cuaderno). */
  function idoneidad(T, H, P7) {
    const hum = clip((H - 40) / 30, 0, 1), f = Number.isFinite(P7) ? 0.6 * hum + 0.4 * clip(P7 / 25, 0, 1) : hum;
    return 100 * briere(T) * f;
  }
  const rocio = (T, H) => { const g = Math.log(Math.max(H, 1) / 100) + 17.62 * T / (243.12 + T); return 243.12 * g / (17.62 - g); };
  /** Sensacion termica (indice de calor, Rothfusz, solo si T>=26) en C */
  function indiceCalor(T, H) {
    if (T < 26) return T; const F = T * 9 / 5 + 32;
    let hi = -42.379 + 2.04901523 * F + 10.14333127 * H - 0.22475541 * F * H - 0.00683783 * F * F - 0.05481717 * H * H + 0.00122874 * F * F * H + 0.00085282 * F * H * H - 0.00000199 * F * F * H * H;
    return (hi - 32) * 5 / 9;
  }
  /** Periodo de incubacion extrinseco del virus en el mosquito, en dias (Focks et al. 1995): mas calor => el mosquito se vuelve infectante antes. */
  const eipDias = (T) => (T >= 18 && T <= 36 ? 4 + Math.exp(5.15 - 0.123 * T) : null);
  const eipPuntaje = (e) => (e == null ? 0 : 100 * clip((16 - e) / 8, 0, 1));         // 8 dias o menos = 100, 16 o mas = 0
  /** Potencial de criaderos: lluvia de los ultimos 14 dias (llenan recipientes) con temperatura suficiente */
  const criaderos = (l14, T) => 100 * clip(l14 / 100, 0, 1) * (T >= 18 ? 1 : 0.4);
  /** Resumen ambiental. ctx: {tmed24, hum24, lluvia7d, lluvia14d} */
  function resumen(c) {
    const idon = idoneidad(c.tmed24, c.hum24, c.lluvia7d), eip = eipDias(c.tmed24), ep = eipPuntaje(eip), cr = criaderos(c.lluvia14d, c.tmed24);
    const comp = 0.4 * idon + 0.3 * ep + 0.3 * cr;
    return { idoneidad: idon, eip, eipPuntaje: ep, criaderos: cr, compuesto: comp, nivel: comp >= 55 ? 'alto' : (comp >= 28 ? 'moderado' : 'bajo') };
  }
  /** Reglas de alerta sobre una lectura y su contexto. ctx: {lluvia24h, tmin24, tmax24, bat, atascado, dropT6h} */
  function alertas(m, c) {
    const a = [];
    if (c.lluvia24h >= 50) a.push({ tipo: 'LLUVIA_INTENSA', severidad: c.lluvia24h >= 100 ? 'alta' : 'media', mensaje: `Lluvia de ${c.lluvia24h.toFixed(0)} mm en 24 h: se llenan recipientes; vigilar criaderos en las proximas 1-2 semanas.` });
    if (m.temp >= 35) a.push({ tipo: 'CALOR', severidad: 'media', mensaje: `Temperatura de ${m.temp.toFixed(1)} C: por encima de 34,5 C la transmision del virus cae, pero hay riesgo para la poblacion.` });
    if (c.dropT6h != null && c.dropT6h >= 8) a.push({ tipo: 'FRENTE_FRIO', severidad: 'baja', mensaje: `Descenso de ${c.dropT6h.toFixed(0)} C en 6 h (frente frio/surazo): la actividad del mosquito baja unos dias.` });
    if (m.bat != null && m.bat < 3.55) a.push({ tipo: 'BATERIA_BAJA', severidad: 'media', mensaje: `Bateria de ${m.bat.toFixed(2)} V: la estacion dejara de transmitir pronto.` });
    if (c.atascado) a.push({ tipo: 'SENSOR_ATASCADO', severidad: 'alta', mensaje: 'La temperatura y la humedad no cambian hace horas: posible sensor trabado o desconectado.' });
    return a;
  }
  const api = { clip, briere, idoneidad, rocio, indiceCalor, eipDias, eipPuntaje, criaderos, resumen, alertas };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ambiente = api;
})(typeof window !== 'undefined' ? window : globalThis);
