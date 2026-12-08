'use strict';
// Motor del modelo copiado SIN cambios del dashboard (Ridge sobre el crecimiento a 4 semanas).
/* Motor del modelo: Ridge sobre el crecimiento a 4 semanas (reimplementado en JS, validado contra Python) */
const Engine = (() => {
  const DAY = 86400000;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const addDays = (s, n) => iso(parse(s) + n * DAY);
  const dow = (s) => new Date(parse(s)).getUTCDay();
  // Semana epidemiológica MMWR (domingo a sábado; la semana 1 contiene el 4 de enero)
  function epiweek(s) {
    const t = parse(s); const wed = new Date(t + 3 * DAY); const Y = wed.getUTCFullYear();
    const jan4 = Date.UTC(Y, 0, 4); const start1 = jan4 - new Date(jan4).getUTCDay() * DAY;
    return { anio: Y, sem: Math.floor((t - start1) / (7 * DAY)) + 1 };
  }
  const erf = (x) => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return s * y; };
  const cdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
  const DATA = { model: null, intervals: null, meta: null };
  function init(d) { DATA.model = d.model; DATA.intervals = d.intervals; DATA.meta = d.meta; }

  // umbrales de brote para una semana objetivo, usando SOLO años anteriores (misma semana ±2)
  function umbrales(S, anioObj, semObj) {
    const idx = new Map(); S.anio.forEach((a, i) => { if (S.casos[i] != null) idx.set(a + '|' + S.sem[i], S.casos[i]); });
    const anios = [...new Set(S.anio)].filter((a) => a < anioObj).sort((a, b) => a - b); const hist = [];
    for (const ya of anios) for (let dw = -2; dw <= 2; dw++) { let ww = semObj + dw; ww = ww < 1 ? ww + 52 : (ww > 52 ? ww - 52 : ww);
      const k = ya + '|' + ww; if (idx.has(k)) hist.push(idx.get(k)); }
    const n = hist.length; const mu = n ? hist.reduce((a, b) => a + b, 0) / n : NaN;
    const sd = n > 2 ? Math.sqrt(hist.reduce((a, b) => a + (b - mu) ** 2, 0) / (n - 1)) : NaN;
    const alto = Math.max(mu + 2 * (isNaN(sd) ? 0 : sd), 10), medio = Math.max(mu + (isNaN(sd) ? 0 : sd), 10);
    return { mu, sd, n_prev: anios.length, alto, medio };
  }
  // variables del modelo en la semana de origen = última del vector (idx i)
  function features(S, i) {
    const lc = (j) => Math.log1p(S.casos[j]); const f = {};
    f.lc = lc(i); for (const k of [1, 2, 3, 4, 8, 12]) f['lc_l' + k] = i - k >= 0 ? lc(i - k) : NaN;
    const mean = (w) => { if (i - w + 1 < 0) return NaN; let s = 0; for (let j = i - w + 1; j <= i; j++) s += lc(j); return s / w; };
    f.lc_m4 = mean(4); f.lc_m8 = mean(8); f.lc_m12 = mean(12); f.crec4 = f.lc - f.lc_l4;
    let s52 = NaN; if (i >= 51) { s52 = 0; for (let j = i - 51; j <= i; j++) s52 += S.casos[j]; } f.acum52 = Math.log1p(s52);
    f.inc = Math.log1p(S.casos[i] / S.pob[i] * 1e5);
    const ang = 2 * Math.PI * S.sem[i] / 52.18; f.sin = Math.sin(ang); f.cos = Math.cos(ang); return f;
  }
  function predictLog(f) { const m = DATA.model; let acc = m.intercept;
    m.features.forEach((k, j) => { let v = f[k]; if (v == null || isNaN(v)) v = m.impute[j]; acc += m.coef[j] * ((v - m.mean[j]) / m.scale[j]); });
    return f.lc + acc; }
  const tramo = (c) => (c <= 10 ? '<10' : (c <= 100 ? '10–100' : '>100'));
  // pronóstico a 4 semanas desde el último dato de la serie
  function forecast(S, i = S.casos.length - 1) {
    const H = DATA.meta.H; const f = features(S, i); const pl = predictLog(f);
    const fo = addDays(S.fecha[i], 7 * H); const ew = epiweek(fo); const u = umbrales(S, ew.anio, ew.sem);
    const plc = Math.max(pl, 0); const q = DATA.intervals[tramo(Math.expm1(plc))];
    const lo = Math.expm1(Math.max(plc + q[0], 0)), hi = Math.expm1(Math.max(plc + q[1], 0));
    const nivel = pl > Math.log1p(u.alto) - DATA.meta.da ? 2 : (pl > Math.log1p(u.medio) - DATA.meta.dm ? 1 : 0);
    const prob = 1 - cdf((Math.log1p(u.alto) - pl) / q[2]);
    return { origen: S.fecha[i], objetivo: fo, sem_obj: ew, casos_origen: S.casos[i], casos: Math.expm1(plc), lo, hi, nivel, prob, umb_alto: u.alto, umb_medio: u.medio, pl, feats: f };
  }
  // validación de datos entrantes (misma lógica que validar_entrada del cuaderno)
  function ingest(S, msg, deps) {
    const r = { ok: false, tipo: 'ERROR', msg: '' };
    if (!deps.includes(msg.departamento)) { r.msg = `Departamento «${msg.departamento}» no pertenece a los 7 con dengue`; return r; }
    const c = Number(msg.casos); if (!Number.isFinite(c) || c < 0 || !Number.isInteger(c)) { r.msg = 'Los casos deben ser un entero ≥ 0'; return r; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(msg.fecha || '')) { r.msg = 'Falta la fecha de inicio de semana (AAAA-MM-DD)'; return r; }
    if (dow(msg.fecha) !== 0) { r.msg = 'La semana epidemiológica debe empezar en domingo'; return r; }
    const last = S.fecha[S.fecha.length - 1]; const diff = Math.round((parse(msg.fecha) - parse(last)) / (7 * DAY));
    if (diff < 0) { const k = S.fecha.indexOf(msg.fecha); if (k < 0) { r.msg = 'Fecha anterior al historial'; return r; }
      S.casos[k] = c; r.ok = true; r.tipo = 'AVISO'; r.msg = `Semana ya existente: se corrigió el valor (${c} casos)`; return r; }
    if (diff === 0) { S.casos[S.casos.length - 1] = c; r.ok = true; r.tipo = 'AVISO'; r.msg = `Se actualizó la última semana (${c} casos)`; return r; }
    if (diff > 1) { r.msg = `Faltan ${diff - 1} semana(s) entre ${last} y ${msg.fecha}: el modelo necesita semanas continuas`; return r; }
    const ew = epiweek(msg.fecha); S.fecha.push(msg.fecha); S.anio.push(ew.anio); S.sem.push(ew.sem); S.casos.push(c); S.pob.push(S.pob[S.pob.length - 1]);
    const prev = S.casos[S.casos.length - 2]; r.ok = true; r.tipo = 'OK'; r.msg = `Semana ${ew.anio}-SE${ew.sem} incorporada (${c} casos)`;
    if (prev >= 20 && c < 0.5 * prev) { r.tipo = 'AVISO'; r.msg += ' · posible sub-reporte (<50 % de la semana previa)'; } return r;
  }
  return { init, parse, iso, addDays, epiweek, forecast, features, predictLog, umbrales, ingest, cdf, tramo };
})();
if (typeof module !== 'undefined') module.exports = Engine;
