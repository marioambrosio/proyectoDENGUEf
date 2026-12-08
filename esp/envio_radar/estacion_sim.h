// Radar del Dengue - generador de clima para el ESP (gemelo de func-radar/src/lib/estacion_sim.js).
// Determinista: la misma hora produce los mismos valores. Sin dependencias de Arduino (se prueba en un PC con g++).
#pragma once
#include <math.h>
#include <stdint.h>
#ifdef ARDUINO
#include <pgmspace.h>
#else
#define PROGMEM
#define pgm_read_float(a) (*(a))
#endif

struct PerfilSim {
  const char* id; double lat, lon, alt;
  double tmean[12], trange[12], rh[12], rain_mes[12];
  double viento, surazo, dir;
  int32_t seed; int64_t anclaD0; int anclaN; const float (*ancla)[4];   // ancla: semanas reales [Tmedia, rango, HR, lluvia_semana]
};
struct ClimaSim { double temp, hum, pres, vel, rafaga, dir, ghi, lux, uv, tagua, bat, mojado, nub, surazo; };
struct LecturaSim { float temp, hum, pres, lluvia, viento, rafaga, uv, tagua, bat; int dir; long lux; };

namespace sim {
static const double PI_ = 3.14159265358979323846, TIP = 0.2794;
inline double clip(double x, double a, double b) { return x < a ? a : (x > b ? b : x); }
inline uint32_t h32(uint32_t x) { x = (x ^ (x >> 16)) * 0x7feb352du; x = (x ^ (x >> 15)) * 0x846ca68bu; return x ^ (x >> 16); }
inline double U(uint32_t seed, int32_t k) { return (double)h32(h32(seed ^ 0x9e3779b9u) + (uint32_t)k * 0x85ebca6bu) / 4294967296.0; }
inline double sstep(double t) { return t * t * (3 - 2 * t); }
inline double N(uint32_t seed, double x) { double i = floor(x), f = sstep(x - i); return U(seed, (int32_t)i) * (1 - f) + U(seed, (int32_t)i + 1) * f; }
const double MA = 17.62, MB = 243.12;
inline double rocio(double T, double rh) { double g = log((rh < 1 ? 1 : rh) / 100) + MA * T / (MB + T); return MB * g / (MA - g); }
inline double hrDesdeRocio(double T, double Td) { return clip(100 * exp(MA * Td / (MB + Td) - MA * T / (MB + T)), 12, 100); }
struct Fecha { int y, m, d; };
inline Fecha civil(int64_t z) {
  z += 719468; int64_t era = (z >= 0 ? z : z - 146096) / 146097; int64_t doe = z - era * 146097;
  int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; int64_t y = yoe + era * 400, doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  int64_t mp = (5 * doy + 2) / 153, d = doy - (153 * mp + 2) / 5 + 1, m = mp < 10 ? mp + 3 : mp - 9; return { (int)(m <= 2 ? y + 1 : y), (int)m, (int)d }; }
inline int diaDelAnio(int y, int m, int d) { bool bis = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0; static const int ac[] = {0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334}; return ac[m - 1] + d + ((bis && m > 2) ? 1 : 0); }
inline double interpMes(const double* a, int doy) { double x = (doy - 0.5) / 365.25 * 12 - 0.5, i = floor(x), f = x - i; int i0 = ((int)i % 12 + 12) % 12, i1 = (((int)i + 1) % 12 + 12) % 12; return a[i0] * (1 - f) + a[i1] * f; }
inline int64_t fdiv(int64_t a, int64_t b) { int64_t q = a / b; return (a % b != 0 && ((a < 0) != (b < 0))) ? q - 1 : q; }
struct Ancla { bool ok; int k; double fila[4]; int64_t ini; };
inline Ancla semanaAncla(const PerfilSim& P, double ts) {
  Ancla a; a.ok = false; a.k = 0; a.ini = 0; if (!P.ancla) return a; int64_t k = fdiv((int64_t)floor(ts) - P.anclaD0, 604800);
  if (k >= 0 && k < P.anclaN) { a.ok = true; a.k = (int)k; for (int j = 0; j < 4; j++) a.fila[j] = pgm_read_float(&P.ancla[k][j]); a.ini = P.anclaD0 + k * 604800; } return a; }

inline double lluviaHora(const PerfilSim& P, int64_t H) {
  uint32_t seed = (uint32_t)P.seed + 101u; double ts = (double)H * 3600 - P.lon / 15 * 3600; Fecha c = civil(fdiv((int64_t)floor(ts), 86400)); int doy = diaDelAnio(c.y, c.m, c.d);
  Ancla ac = semanaAncla(P, ts); const double mu = 2.5; double pi_ = interpMes(P.rain_mes, doy) / (30.4 * 24 * mu); if (ac.ok) pi_ = clip(ac.fila[3] / (168 * mu), 0.004, 0.8);
  int64_t b0 = fdiv(H, 3); double amt = 0;
  for (int64_t b = b0 - 1; b <= b0; b++) {
    double gg = 1 + 0.85 * cos(2 * PI_ * ((double)(b * 3) + 1.5 - 17) / 24); double pb = clip(pi_ * 1.5 * gg, 0, 0.97); if (U(seed, (int32_t)(4 * b)) >= pb) continue;
    int64_t ini = b * 3 + (int64_t)floor(U(seed, (int32_t)(4 * b + 1)) * 3), dur = 1 + (int64_t)floor(U(seed, (int32_t)(4 * b + 2)) * 3);
    if (H >= ini && H < ini + dur) { double v = (0.4 + 1.2 * U(seed, (int32_t)(4 * b + 3))) * mu * pow(-log(1 - U(seed + 7u, (int32_t)H)), 1.4) / 1.2422; if (v > amt) amt = v; }
  }
  return amt; }
inline double factorSemana(const PerfilSim& P, double ts) {
  Ancla ac = semanaAncla(P, ts); if (!ac.ok) return 1; static int32_t ks = -1, kk = -1; static double kf = 1;
  if (ks == P.seed && kk == ac.k) return kf;
  double tot = 0; int64_t H0 = (int64_t)floor(((double)ac.ini + P.lon / 15 * 3600) / 3600); for (int h = 0; h < 168; h++) tot += lluviaHora(P, H0 + h);
  kf = tot < 0.05 ? 1 : clip(ac.fila[3] / tot, 0.25, 4); ks = P.seed; kk = ac.k; return kf; }
inline double lluviaIntervalo(const PerfilSim& P, double t0, double t1) {
  double acc = 0; const double sl = 900; for (int64_t s = (int64_t)floor(t0 / sl); (double)s * sl < t1; s++) {
    double a = fmax(t0, (double)s * sl), b = fmin(t1, (double)(s + 1) * sl); if (b <= a) continue; double tl = (double)s * sl + sl / 2 + P.lon / 15 * 3600; int64_t H = (int64_t)floor(tl / 3600); int q = (int)floor((tl - (double)H * 3600) / sl);
    double w[4], sw = 0; for (int j = 0; j < 4; j++) { w[j] = -log(1 - U((uint32_t)P.seed + 211u, (int32_t)(H * 4 + j))); sw += w[j]; }
    acc += lluviaHora(P, H) * factorSemana(P, (double)s * sl + sl / 2) * (w[q] / sw) * ((b - a) / sl); }
  return acc; }
inline double szDia(const PerfilSim& P, uint32_t seed, double dia, int doy) { return (doy >= 120 && doy <= 245 && P.surazo > 0) ? clip((N(seed + 31u, dia / 4.5) - 0.72) / 0.16, 0, 1) * P.surazo : 0; }
inline double eTdia(uint32_t seed, double dia, double sz) { return (N(seed + 3u, dia / 2.6) - 0.5) * 2 * 2.2 - 6.5 * sz; }
inline double eDdia(uint32_t seed, double dia, double sz) { return (N(seed + 9u, dia / 3.1) - 0.5) * 2 * 2.6 - 3 * sz; }
inline void mediaSemana(const PerfilSim& P, uint32_t seed, const Ancla& ac, double* out) {
  static int32_t ks = -1, kk = -1; static double ka = 0, kb = 0; if (ks == P.seed && kk == ac.k) { out[0] = ka; out[1] = kb; return; }
  double a = 0, b = 0; int64_t d0 = fdiv((int64_t)floor(((double)ac.ini + P.lon / 15 * 3600)), 86400); for (int i = 0; i < 7; i++) { double dia = (double)(d0 + i); Fecha cc = civil(d0 + i); double sz = szDia(P, seed, dia, diaDelAnio(cc.y, cc.m, cc.d)); a += eTdia(seed, dia, sz); b += eDdia(seed, dia, sz); }
  ka = a / 7; kb = b / 7; ks = P.seed; kk = ac.k; out[0] = ka; out[1] = kb; }
inline double curvaDiaria(double h2) { return h2 <= 14.5 ? 0.5 - 0.5 * cos(PI_ * (h2 - 6) / 8.5) : 0.5 + 0.5 * cos(PI_ * (h2 - 14.5) / 15.5); }

inline ClimaSim clima(const PerfilSim& P, double ts) {
  uint32_t seed = (uint32_t)P.seed; double tl = ts + P.lon / 15 * 3600; double dia = floor(tl / 86400), hh = (tl - dia * 86400) / 3600; Fecha c = civil(fdiv((int64_t)floor(ts), 86400)); int doy = diaDelAnio(c.y, c.m, c.d);
  Ancla ac = semanaAncla(P, ts); double Tm, R, RH;
  if (ac.ok) { Tm = ac.fila[0]; R = ac.fila[1]; RH = ac.fila[2]; } else { Tm = interpMes(P.tmean, doy); R = interpMes(P.trange, doy); RH = interpMes(P.rh, doy); }
  double sz = szDia(P, seed, dia, doy), eT = eTdia(seed, dia, sz), eD = eDdia(seed, dia, sz), nubDia = clip((N(seed + 5u, dia / 2.2) - 0.25) * 1.6, 0, 1);
  if (ac.ok) { double m[2]; mediaSemana(P, seed, ac, m); eT -= m[0]; eD -= m[1]; }
  double Td0 = rocio(Tm, RH) - (0.1 + 3.2 * (1 - RH / 100)) + eD, Rd = R * (1.17 - 0.45 * nubDia) * (1 + 0.12 * sz);
  double h2 = hh < 6 ? hh + 24 : hh, f = curvaDiaria(h2);
  int64_t H = (int64_t)floor(tl / 3600); double fc = factorSemana(P, ts); double l0 = lluviaHora(P, H) * fc, l1 = lluviaHora(P, H - 1) * fc, l2 = lluviaHora(P, H - 2) * fc;
  double mojado = clip((l0 + 0.6 * l1 + 0.3 * l2) / 2.5, 0, 1);
  double comp = (doy >= 120 && doy <= 245) ? 0.35 * P.surazo : 0; double T = Tm + 0.32 + comp + eT - Rd / 2 + Rd * f - 3.2 * mojado; if (T > 37) T = 37 + (T - 37) * 0.35;
  double Td = Td0 + (T - 0.8 - Td0) * mojado * 0.85, rh = hrDesdeRocio(T, fmin(Td, T));
  double alt = P.alt, p0 = 1013.25 * pow(1 - 2.25577e-5 * alt, 5.25588);
  double pres = p0 + 0.9 * cos(2 * PI_ * (hh - 10) / 12) + (N(seed + 13u, tl / 86400 / 2.7) - 0.5) * 2 * 2.4 - 1.3 * mojado + 3.5 * sz;
  double dirAdj = sz > 0.15 ? 190 : P.dir, dif = (N(seed + 17u, tl / 5400) - 0.5) * 2 * 70, dir = fmod(fmod(dirAdj + dif, 360) + 360, 360);
  double diur = 0.5 + 0.5 * cos(2 * PI_ * (hh - 14) / 24), uw = clip(N(seed + 19u, tl / 600), 0.02, 0.93), vel = P.viento * (0.45 + 1.1 * diur) * (1 + 1.1 * sz) * sqrt(-log(1 - uw)) / 0.886;
  double rafaga = vel * (1.35 + 0.8 * N(seed + 23u, tl / 300)); if (rafaga > 20) rafaga = 20 + (rafaga - 20) * 0.3;
  double decl = 23.44 * PI_ / 180 * sin(2 * PI_ * (doy - 81) / 365), phi = P.lat * PI_ / 180, ha = (hh - 12) * 15 * PI_ / 180;
  double sen = fmax(0, sin(phi) * sin(decl) + cos(phi) * cos(decl) * cos(ha));
  double nub = clip(0.6 * clip((rh - 55) / 45, 0, 1) + 0.5 * mojado + 0.35 * (N(seed + 29u, tl / 3000) - 0.5), 0, 1);
  double ghi = 1050 * pow(sen, 1.15) * (1 - 0.75 * pow(nub, 1.2)), uv = 11.5 * pow(sen, 2.4) * (1 + 0.07 * alt / 1000) * (1 - 0.7 * nub);
  double tw = 0, sw = 0; for (int k = 0; k <= 12; k++) { double w = exp(-k / 6.0), tt = ts - k * 1800, tl2 = tt + P.lon / 15 * 3600, d2 = floor(tl2 / 86400), h22 = (tl2 - d2 * 86400) / 3600, h3 = h22 < 6 ? h22 + 24 : h22;
    tw += w * (Tm + 0.32 + comp + eT - Rd / 2 + Rd * curvaDiaria(h3)); sw += w; }
  double tagua = tw / sw + 0.4 * (1 - nub) - 0.2;
  double bat = 3.78 + (U(seed + 41u, 0) - 0.5) * 0.14 + 0.34 * clip(ghi / 600, 0, 1) + 0.08 * sin(dia / 11) + (U(seed + 37u, (int32_t)floor(ts / 600)) - 0.5) * 0.02;
  ClimaSim r = {T, rh, pres, vel, rafaga, dir, ghi, ghi * 105, uv, tagua, clip(bat, 3.45, 4.18), mojado, nub, sz}; return r; }

inline double redond(double x, double dec) { double p = pow(10.0, dec); return floor(x * p + 0.5) / p; }
// Lectura medida por el nodo (con imperfecciones) para el intervalo (ts-dt, ts]
inline LecturaSim lectura(const PerfilSim& P, double ts, double dt, bool sinProteccion = false) {
  ClimaSim t = clima(P, ts); uint32_t s = (uint32_t)P.seed + 555u; int32_t k = (int32_t)floor(ts / 60);
  double sesgoT = (U(s, 1) - 0.5) * 0.8, sesgoH = (U(s, 2) - 0.5) * 5, sesgoP = (U(s, 3) - 0.5) * 2.4;
  double g = (U(s, k * 5 + 11) + U(s, k * 5 + 12) + U(s, k * 5 + 13) + U(s, k * 5 + 14) - 2) * 1.73;
  double sol = sinProteccion ? fmin(2.2, t.ghi / 450 * 1.8 / (1 + t.vel)) : fmin(0.5, t.ghi / 1000 * 0.6 / (1 + t.vel));
  double temp = t.temp + sesgoT + sol + g * 0.12, hum = t.hum + sesgoH - sol * 2.2 + g * 0.8, pres = t.pres + sesgoP + g * 0.15;
  double mm = lluviaIntervalo(P, ts - dt, ts); mm *= 1 - clip(0.03 + 0.012 * t.vel, 0, 0.18);
  double tips = floor(mm / TIP + (U(s, k * 5 + 15) - 0.5) + 0.5); if (tips < 0) tips = 0;
  LecturaSim o; o.temp = (float)redond(temp, 1); o.hum = (float)redond(clip(hum, 8, 100), 1); o.pres = (float)redond(pres, 1); o.lluvia = (float)redond(tips * TIP, 1);
  o.viento = (float)(floor(t.vel * 10 + 0.5) / 10); o.rafaga = (float)(floor(fmax(t.rafaga, t.vel) * 10 + 0.5) / 10); o.dir = ((int)floor(t.dir + 0.5)) % 360;
  o.lux = (long)(floor(t.lux / 10 + 0.5) * 10); o.uv = (float)redond(t.uv, 1); o.tagua = (float)redond(t.tagua + (U(s, 4) - 0.5) * 0.4 + g * 0.06, 1); o.bat = (float)redond(t.bat, 2); return o; }
}  // namespace sim
