'use strict';
/* Generador de clima de una estacion meteorologica (determinista: la misma hora produce los mismos valores).
   Se usa en la nube (modo demo), en el navegador y tiene un gemelo en C++ para el ESP (estacion_sim.h).
   Los perfiles salen de los datos reales del cuaderno (NASA POWER semanal 2015-2026 por municipio). */
const PI = Math.PI, clip = (x, a, b) => Math.min(Math.max(x, a), b);
const MUL = (a, b) => Math.imul(a, b);
function h32(x) { x |= 0; x = MUL(x ^ (x >>> 16), 0x7feb352d); x = MUL(x ^ (x >>> 15), 0x846ca68b); return (x ^ (x >>> 16)) >>> 0; }
const U = (seed, k) => h32((h32(seed ^ 0x9e3779b9) + MUL(k, 0x85ebca6b)) | 0) / 4294967296;      // uniforme [0,1)
const sstep = (t) => t * t * (3 - 2 * t);
function N(seed, x) { const i = Math.floor(x), f = sstep(x - i); return U(seed, i) * (1 - f) + U(seed, i + 1) * f; }   // ruido suave [0,1]
const MAGNUS_A = 17.62, MAGNUS_B = 243.12;
const rocio = (T, rh) => { const g = Math.log(Math.max(rh, 1) / 100) + MAGNUS_A * T / (MAGNUS_B + T); return MAGNUS_B * g / (MAGNUS_A - g); };
const hrDesdeRocio = (T, Td) => clip(100 * Math.exp(MAGNUS_A * Td / (MAGNUS_B + Td) - MAGNUS_A * T / (MAGNUS_B + T)), 12, 100);
const DIAS_MES = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// dias desde 1970 -> fecha civil (Hinnant)
function civil(z) { z += 719468; const era = Math.floor(z / 146097), doe = z - era * 146097, yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400, doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153), d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return { y: m <= 2 ? y + 1 : y, m, d }; }
const diaDelAnio = (y, m, d) => { const bis = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; const ac = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]; return ac[m - 1] + d + (bis && m > 2 ? 1 : 0); };
function interpMes(arr, doy) { const x = (doy - 0.5) / 365.25 * 12 - 0.5, i = Math.floor(x), f = x - i; return arr[((i % 12) + 12) % 12] * (1 - f) + arr[(((i + 1) % 12) + 12) % 12] * f; }
function semanaAncla(P, tsSeg) {            // semana MMWR (domingo) -> fila de anclaje real [Tmedia, rango, HR, lluvia_semana]
  if (!P.ancla) return null; const d0 = Date.parse(P.ancla.desde + 'T00:00:00Z') / 1000, k = Math.floor((tsSeg - d0) / 604800);
  return k >= 0 && k < P.ancla.sem.length ? { k, fila: P.ancla.sem[k], ini: d0 + k * 604800 } : null; }
const SEM = 1000;
function lluviaHora(P, H) {                  // mm de lluvia en la hora absoluta H (hora solar local), sin escalar por el ancla
  const seed = (P.seed | 0) + 101, hod = ((H % 24) + 24) % 24, ts = H * 3600 - P.lon / 15 * 3600, c = civil(Math.floor(ts / 86400)), doy = diaDelAnio(c.y, c.m, c.d);
  const ac = semanaAncla(P, ts); const mu = 2.5;
  let pi = interpMes(P.rain_mes, doy) / (30.4 * 24 * mu); if (ac) pi = clip(ac.fila[3] / (168 * mu), 0.004, 0.8);
  const g = (hh) => 1 + 0.85 * Math.cos(2 * PI * (hh - 17) / 24);
  const b0 = Math.floor(H / 3); let amt = 0;
  for (let b = b0 - 1; b <= b0; b++) {
    const pb = clip(pi * 1.5 * g(b * 3 + 1.5), 0, 0.97); if (U(seed, 4 * b) >= pb) continue;
    const ini = b * 3 + Math.floor(U(seed, 4 * b + 1) * 3), dur = 1 + Math.floor(U(seed, 4 * b + 2) * 3);
    if (H >= ini && H < ini + dur) amt = Math.max(amt, (0.4 + 1.2 * U(seed, 4 * b + 3)) * mu * Math.pow(-Math.log(1 - U(seed + 7, H)), 1.4) / 1.2422);
  }
  return amt;
}
function factorSemana(P, ts) {               // escala las horas de una semana anclada para que sumen la lluvia real de esa semana
  const ac = semanaAncla(P, ts); if (!ac) return 1; const key = P.seed + ':' + ac.k; P._fc = P._fc || {}; if (P._fc[key] !== undefined) return P._fc[key];
  let tot = 0; const H0 = Math.floor((ac.ini + P.lon / 15 * 3600) / 3600); for (let h = 0; h < 168; h++) tot += lluviaHora(P, H0 + h);
  return (P._fc[key] = tot < 0.05 ? 1 : clip(ac.fila[3] / tot, 0.25, 4)); }
function lluviaIntervalo(P, t0, t1) {        // mm entre t0 y t1 (segundos UTC), con ranuras de 15 min
  let acc = 0; const sl = 900; for (let s = Math.floor(t0 / sl); s * sl < t1; s++) {
    const a = Math.max(t0, s * sl), b = Math.min(t1, (s + 1) * sl); if (b <= a) continue; const tl = s * sl + sl / 2 + P.lon / 15 * 3600, H = Math.floor(tl / 3600), q = Math.floor((tl - H * 3600) / sl);
    let w = [0, 1, 2, 3].map((j) => -Math.log(1 - U((P.seed | 0) + 211, H * 4 + j))); const sw = w[0] + w[1] + w[2] + w[3];
    acc += lluviaHora(P, H) * factorSemana(P, s * sl + sl / 2) * (w[q] / sw) * ((b - a) / sl) * 4 / 4 * 1; }
  return acc; }
const szDia = (P, seed, dia, doy) => ((doy >= 120 && doy <= 245 && P.surazo > 0) ? clip((N(seed + 31, dia / 4.5) - 0.72) / 0.16, 0, 1) * P.surazo : 0);
const eTdia = (seed, dia, sz) => (N(seed + 3, dia / 2.6) - 0.5) * 2 * 2.2 - 6.5 * sz, eDdia = (seed, dia, sz) => (N(seed + 9, dia / 3.1) - 0.5) * 2 * 2.6 - 3 * sz;
function mediaSemana(P, seed, ac) {   // media de los ruidos diarios en la semana anclada: se resta para que la media semanal coincida con el dato real
  P._ms = P._ms || {}; const key = seed + ':' + ac.k; if (P._ms[key]) return P._ms[key]; let a = 0, b = 0;
  for (let i = 0; i < 7; i++) { const dia = Math.floor((ac.ini + P.lon / 15 * 3600) / 86400) + i, cc = civil(dia), sz = szDia(P, seed, dia, diaDelAnio(cc.y, cc.m, cc.d)); a += eTdia(seed, dia, sz); b += eDdia(seed, dia, sz); }
  return (P._ms[key] = [a / 7, b / 7]); }
/* Valores FISICOS verdaderos en el instante ts (segundos UTC) */
function clima(P, ts) {
  const seed = P.seed | 0, tl = ts + P.lon / 15 * 3600, dia = Math.floor(tl / 86400), hh = (tl - dia * 86400) / 3600, c = civil(Math.floor(ts / 86400)), doy = diaDelAnio(c.y, c.m, c.d), mes = c.m;
  const ac = semanaAncla(P, ts); let Tm, R, RH;
  if (ac) { Tm = ac.fila[0]; R = ac.fila[1]; RH = ac.fila[2]; } else { Tm = interpMes(P.tmean, doy); R = interpMes(P.trange, doy); RH = interpMes(P.rh, doy); }
  // frentes frios ("surazos") de mayo a agosto
  const sz = szDia(P, seed, dia, doy); let eT = eTdia(seed, dia, sz), eD = eDdia(seed, dia, sz); const nubDia = clip((N(seed + 5, dia / 2.2) - 0.25) * 1.6, 0, 1);
  if (ac) { const m = mediaSemana(P, seed, ac); eT -= m[0]; eD -= m[1]; }
  const Td0 = rocio(Tm, RH) - (0.1 + 3.2 * (1 - RH / 100)) + eD;
  const Rd = R * (1.17 - 0.45 * nubDia) * (1 + 0.12 * sz);
  const h2 = hh < 6 ? hh + 24 : hh;
  const f = h2 <= 14.5 ? 0.5 - 0.5 * Math.cos(PI * (h2 - 6) / 8.5) : 0.5 + 0.5 * Math.cos(PI * (h2 - 14.5) / 15.5);
  const H = Math.floor(tl / 3600), fc = factorSemana(P, ts), lh = (k) => lluviaHora(P, H - k) * fc;
  const mojado = clip((lh(0) + 0.6 * lh(1) + 0.3 * lh(2)) / 2.5, 0, 1);
  const comp = (doy >= 120 && doy <= 245) ? 0.35 * P.surazo : 0;     // la climatologia ya incluye los frentes frios: se compensa el doble conteo
  let T = Tm + 0.32 + comp + eT - Rd / 2 + Rd * f - 3.2 * mojado; if (T > 37) T = 37 + (T - 37) * 0.35;
  const Td = Td0 + (T - 0.8 - Td0) * mojado * 0.85, rh = hrDesdeRocio(T, Math.min(Td, T));
  const alt = P.alt, p0 = 1013.25 * Math.pow(1 - 2.25577e-5 * alt, 5.25588);
  const pres = p0 + 0.9 * Math.cos(2 * PI * (hh - 10) / 12) + (N(seed + 13, tl / 86400 / 2.7) - 0.5) * 2 * 2.4 - 1.3 * mojado + 3.5 * sz;
  const dirAdj = sz > 0.15 ? 190 : P.dir, dif = (N(seed + 17, tl / 5400) - 0.5) * 2 * 70, dir = ((dirAdj + dif) % 360 + 360) % 360;
  const diur = 0.5 + 0.5 * Math.cos(2 * PI * (hh - 14) / 24), uw = clip(N(seed + 19, tl / 600), 0.02, 0.93), vel = P.viento * (0.45 + 1.1 * diur) * (1 + 1.1 * sz) * Math.sqrt(-Math.log(1 - uw)) / 0.886;
  let rafaga = vel * (1.35 + 0.8 * N(seed + 23, tl / 300)); if (rafaga > 20) rafaga = 20 + (rafaga - 20) * 0.3;
  const decl = 23.44 * PI / 180 * Math.sin(2 * PI * (doy - 81) / 365), phi = P.lat * PI / 180, ha = (hh - 12) * 15 * PI / 180;
  const sen = Math.max(0, Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(ha));
  const nub = clip(0.6 * clip((rh - 55) / 45, 0, 1) + 0.5 * mojado + 0.35 * (N(seed + 29, tl / 3000) - 0.5), 0, 1);
  const ghi = 1050 * Math.pow(sen, 1.15) * (1 - 0.75 * Math.pow(nub, 1.2)), uv = 11.5 * Math.pow(sen, 2.4) * (1 + 0.07 * alt / 1000) * (1 - 0.7 * nub);
  let tw = 0, sw = 0; for (let k = 0; k <= 12; k++) { const w = Math.exp(-k / 6), tt = ts - k * 1800, tl2 = tt + P.lon / 15 * 3600, d2 = Math.floor(tl2 / 86400), h22 = (tl2 - d2 * 86400) / 3600, h3 = h22 < 6 ? h22 + 24 : h22;
    const f2 = h3 <= 14.5 ? 0.5 - 0.5 * Math.cos(PI * (h3 - 6) / 8.5) : 0.5 + 0.5 * Math.cos(PI * (h3 - 14.5) / 15.5); tw += w * (Tm + 0.32 + comp + eT - Rd / 2 + Rd * f2); sw += w; }
  const tagua = tw / sw + 0.4 * (1 - nub) - 0.2;
  const bat = 3.78 + (U(seed + 41, 0) - 0.5) * 0.14 + 0.34 * clip(ghi / 600, 0, 1) + 0.08 * Math.sin(dia / 11) + (U(seed + 37, Math.floor(ts / 600)) - 0.5) * 0.02;
  return { temp: T, hum: rh, pres, vel, rafaga, dir, ghi, lux: ghi * 105, uv, tagua, bat: clip(bat, 3.45, 4.18), mojado, nub, surazo: sz };
}
const TIP = 0.2794;               // mm por vuelco del pluviometro de balancin
/* Lectura medida por el nodo (con imperfecciones de sensor), para el intervalo (ts-dt, ts] */
function lectura(P, ts, dtSeg, opc = {}) {
  const t = clima(P, ts), s = (P.seed | 0) + 555, k = Math.floor(ts / 60), sesgoT = (U(s, 1) - 0.5) * 0.8, sesgoH = (U(s, 2) - 0.5) * 5, sesgoP = (U(s, 3) - 0.5) * 2.4;
  const g = () => (U(s, k * 5 + 11) + U(s, k * 5 + 12) + U(s, k * 5 + 13) + U(s, k * 5 + 14) - 2) * 1.73;          // ruido ~N(0,1)
  const sol = opc.sinProteccion ? Math.min(2.2, t.ghi / 450 * 1.8 / (1 + t.vel)) : Math.min(0.5, t.ghi / 1000 * 0.6 / (1 + t.vel));    // calentamiento por radiacion
  let temp = t.temp + sesgoT + sol + g() * 0.12, hum = t.hum + sesgoH - sol * 2.2 + g() * 0.8, pres = t.pres + sesgoP + g() * 0.15;
  let mm = lluviaIntervalo(P, ts - dtSeg, ts); mm *= 1 - clip(0.03 + 0.012 * t.vel, 0, 0.18);                       // subcaptacion por viento
  const tips = Math.max(0, Math.round(mm / TIP + (U(s, k * 5 + 15) - 0.5))), lluvia = tips * TIP;
  const out = { temp: +temp.toFixed(1), hum: +clip(hum, 8, 100).toFixed(1), pres: +pres.toFixed(1), lluvia: +lluvia.toFixed(1), viento: +(Math.round(t.vel * 10) / 10).toFixed(1), rafaga: +(Math.round(Math.max(t.rafaga, t.vel) * 10) / 10).toFixed(1),
    dir: Math.round(t.dir) % 360, lux: Math.round(t.lux / 10) * 10, uv: +t.uv.toFixed(1), tagua: +(t.tagua + (U(s, 4) - 0.5) * 0.4 + g() * 0.06).toFixed(1), bat: +t.bat.toFixed(2) };
  return out;
}
const hashTexto = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = MUL(h ^ t.charCodeAt(i), 16777619); return h | 0; };
function perfil(base, dep) { const p = Object.assign({}, base[dep]); p.seed = hashTexto(p.id); return p; }
module.exports = { clima, lectura, lluviaIntervalo, perfil, hashTexto, rocio, hrDesdeRocio, U, N, h32, TIP, civil, diaDelAnio };
if (typeof window !== 'undefined') window.EstacionSim = module.exports;
