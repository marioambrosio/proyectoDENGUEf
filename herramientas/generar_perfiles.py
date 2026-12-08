"""Genera perfiles.json (nube y tablero) y perfiles.h (ESP) con el clima REAL de cada departamento.
Uso:  python generar_perfiles.py <carpeta del zip consolidado_estudio>
Toma el municipio mas poblado de cada departamento con casos, calcula su climatologia mensual (NASA POWER semanal 2015-2025) y guarda las
semanas reales desde 2025 ("ancla") para que la simulacion reproduzca el tiempo que realmente hizo."""
import sys, json, datetime, pandas as pd
D = sys.argv[1].rstrip('/') + '/'
m = pd.read_csv(D + '05_municipio_semana.csv'); e = pd.read_csv(D + '04_municipios_con_casos.csv')
rep = e.sort_values('poblacion_censo_2024', ascending=False).groupby('departamento').head(1)
viento = {'Santa Cruz': 3.1, 'Cochabamba': 2.3, 'Tarija': 2.0, 'Beni': 2.4, 'La Paz': 1.5, 'Pando': 1.6, 'Chuquisaca': 2.1}   # m/s medio (supuesto de trabajo)
surazo = {'Santa Cruz': 1.0, 'Cochabamba': 0.3, 'Tarija': 0.3, 'Beni': 1.0, 'La Paz': 0.2, 'Pando': 0.8, 'Chuquisaca': 1.0}    # intensidad de frentes frios (0-1)
dirb = {'Santa Cruz': 20, 'Cochabamba': 350, 'Tarija': 160, 'Beni': 30, 'La Paz': 30, 'Pando': 45, 'Chuquisaca': 40}            # viento dominante (grados)
out = {}
for _, r in rep.iterrows():
    g = m[m.mun_id == r.mun_id].copy(); g['f'] = pd.to_datetime(g.fecha_inicio_semana); g['mes'] = g.f.dt.month
    cl = g[g.anio <= 2025].groupby('mes').agg(t=('temperatura_media', 'mean'), tx=('temperatura_max', 'mean'), tn=('temperatura_min', 'mean'), rh=('humedad_relativa', 'mean'), p=('precipitacion_mm', 'mean'))
    p = {'id': r.mun_id, 'municipio': r.municipio, 'departamento': r.departamento, 'lat': round(float(r.lat), 4), 'lon': round(float(r.lon), 4), 'alt': float(r.elevacion_m),
         'tmean': [round(float(x), 2) for x in cl.t], 'trange': [round(float(a - b), 2) for a, b in zip(cl.tx, cl.tn)], 'rh': [round(float(x), 1) for x in cl.rh],
         'rain_mes': [round(float(x) * 52.18 / 12, 1) for x in cl.p], 'viento': viento[r.departamento], 'surazo': surazo[r.departamento], 'dir': dirb[r.departamento]}
    a = g[g.f >= '2025-01-01'][['fecha_inicio_semana', 'temperatura_media', 'temperatura_max', 'temperatura_min', 'humedad_relativa', 'precipitacion_mm']].dropna()
    p['ancla'] = {'desde': a.fecha_inicio_semana.iloc[0], 'sem': [[round(float(x.temperatura_media), 2), round(float(x.temperatura_max - x.temperatura_min), 2), round(float(x.humedad_relativa), 1), round(float(x.precipitacion_mm), 1)] for _, x in a.iterrows()]}
    out[r.departamento] = p
json.dump(out, open('perfiles.json', 'w'), ensure_ascii=False, separators=(',', ':'))
def hashTexto(t):                       # mismo FNV-1a de 32 bits que estacion_sim.js
    h = 2166136261
    for ch in t: h = ((h ^ ord(ch)) * 16777619) & 0xffffffff
    return h - (1 << 32) if h >= (1 << 31) else h
arr = lambda a: '{' + ', '.join(str(x) for x in a) + '}'
o = ['// Generado por herramientas/generar_perfiles.py. No editar a mano.', '#pragma once', '#include "estacion_sim.h"', '#include <string.h>', '']
for i, (k, p) in enumerate(out.items()):
    o.append(f'static const float ANCLA_{i}[{len(p["ancla"]["sem"])}][4] PROGMEM = {{' + ','.join('{' + ','.join(f"{v}f" for v in r) + '}' for r in p['ancla']['sem']) + '};')
o += ['', 'static const PerfilSim PERFILES[] = {']
for i, (k, p) in enumerate(out.items()):
    d0 = int(datetime.datetime.strptime(p['ancla']['desde'], '%Y-%m-%d').replace(tzinfo=datetime.timezone.utc).timestamp())
    o.append(f'  {{"{p["id"]}", {p["lat"]}, {p["lon"]}, {p["alt"]}, {arr(p["tmean"])}, {arr(p["trange"])}, {arr(p["rh"])}, {arr(p["rain_mes"])}, {p["viento"]}, {p["surazo"]}, {p["dir"]}, {hashTexto(p["id"])}, {d0}LL, {len(p["ancla"]["sem"])}, ANCLA_{i}}},  // {k}: {p["municipio"]}')
o += ['};', 'static const char* const PERFIL_DEP[] = {' + ', '.join(f'"{k}"' for k in out) + '};',
      'static const PerfilSim* perfilPorDepartamento(const char* dep) { for (unsigned i = 0; i < sizeof(PERFIL_DEP) / sizeof(PERFIL_DEP[0]); i++) if (strcmp(PERFIL_DEP[i], dep) == 0) return &PERFILES[i]; return &PERFILES[0]; }']
open('perfiles.h', 'w').write('\n'.join(o) + '\n'); print('listo: perfiles.json y perfiles.h')
