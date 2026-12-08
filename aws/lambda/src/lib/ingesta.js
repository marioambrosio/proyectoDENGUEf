'use strict';
// Logica de ingesta compartida por el IoT Hub (procesarEventos) y el simulador de red (simularRed).
const { sql } = require('./db');
const { E, DEPS, ultimaBase, cargarSerie } = require('./serie');
const A = require('./ambiente');
const { parsear, validarSensor, validarCasos, validarComun, calidadFlags } = require('./validar');
const { enviarRiesgo } = require('./riesgo');
const ERR_DUPLICADO = [2601, 2627];

function clasificar(eventos, context) {
  const cola = []; let descartados = 0;
  for (const e of eventos) {
    try {
      const m = parsear(e); let motivo;
      if (m && m.tipo === 'sensor') motivo = validarSensor(m);
      else if (m && m.tipo === 'casos') motivo = validarCasos(m);
      else if (m && m.tipo === 'hola') motivo = validarComun(m);
      else motivo = 'tipo desconocido';
      if (motivo) { descartados++; context.warn(`Mensaje descartado: ${motivo}`); continue; }
      cola.push(m);
    } catch (err) { descartados++; context.warn(`Mensaje ilegible: ${err.message}`); }
  }
  return { cola, descartados };
}

/** Contexto acumulado de un dispositivo: lluvia de 24 h / 7 d / 14 d, temperatura de 24 h, cobertura y ultimas lecturas. */
async function cargarContexto(pool, dev, ts) {
  const q = await pool.request().input('dev', sql.NVarChar(32), dev).input('ts', sql.DateTime2(0), ts).query(`
    SELECT SUM(CASE WHEN Ts > DATEADD(HOUR, -24, @ts) THEN LluviaMm END) AS l24, SUM(CASE WHEN Ts > DATEADD(DAY, -7, @ts) THEN LluviaMm END) AS l7, SUM(LluviaMm) AS l14,
           MIN(Ts) AS primero, COUNT(CASE WHEN Ts > DATEADD(HOUR, -24, @ts) THEN 1 END) AS n24,
           AVG(CASE WHEN Ts > DATEADD(HOUR, -24, @ts) THEN CAST(TempC AS FLOAT) END) AS tmed, AVG(CASE WHEN Ts > DATEADD(HOUR, -24, @ts) THEN CAST(HumPct AS FLOAT) END) AS hmed
    FROM dbo.Sensores WHERE DeviceId = @dev AND Ts > DATEADD(DAY, -14, @ts) AND Ts <= @ts;
    SELECT TOP 12 TempC AS temp, HumPct AS hum, Ts AS ts FROM dbo.Sensores WHERE DeviceId = @dev AND Ts <= @ts ORDER BY Ts DESC, Id DESC;
    SELECT TOP 1 TempC AS temp FROM dbo.Sensores WHERE DeviceId = @dev AND Ts <= DATEADD(HOUR, -6, @ts) AND Ts > DATEADD(HOUR, -9, @ts) ORDER BY Ts DESC;`);
  const a = q.recordsets[0][0] || {}, rec = q.recordsets[1] || [], t6 = (q.recordsets[2] || [])[0];
  return { l24: a.l24 || 0, l7: a.l7 || 0, l14: a.l14 || 0, primero: a.primero ? new Date(a.primero) : null, n24: a.n24 || 0, tmed: a.tmed, hmed: a.hmed,
           recientes: rec.map((r) => ({ temp: +r.temp, hum: +r.hum, ts: r.ts })), t6h: t6 ? +t6.temp : null };
}
/** Aplica un mensaje al contexto en memoria y devuelve lo derivado (sin tocar la base: facil de probar). */
function derivar(m, ctx) {
  const ts = new Date(m.ts), ll = Number.isFinite(m.lluvia) ? m.lluvia : 0;
  const previa = ctx.recientes[0]; const flags = calidadFlags(m, previa);
  ctx.l24 += ll; ctx.l7 += ll; ctx.l14 += ll;
  const dias = ctx.primero ? Math.min(14, Math.max(0, (ts - ctx.primero) / 86400000)) : 0;      // dias de historia disponibles
  const l7 = dias >= 1 ? ctx.l7 * 7 / Math.min(7, dias) : NaN, l14 = dias >= 1 ? ctx.l14 * 14 / Math.min(14, dias) : NaN;
  const n = ctx.n24; const tmed = n >= 6 ? (ctx.tmed * n + m.temp) / (n + 1) : m.temp, hmed = n >= 6 ? (ctx.hmed * n + m.hum) / (n + 1) : m.hum;
  ctx.tmed = tmed; ctx.hmed = hmed; ctx.n24 = Math.min(n + 1, 2000);
  const idon = A.idoneidad(m.temp, m.hum, l7);
  const res = A.resumen({ tmed24: tmed, hum24: hmed, lluvia7d: l7, lluvia14d: l14 });
  const rec12 = [{ temp: m.temp, hum: m.hum }, ...ctx.recientes].slice(0, 12);
  const atascado = !m.sim && rec12.length >= 12 && rec12.every((r) => r.temp === rec12[0].temp && r.hum === rec12[0].hum);
  const al = A.alertas(m, { lluvia24h: ctx.l24, dropT6h: ctx.t6h != null ? ctx.t6h - m.temp : null, atascado });
  ctx.recientes.unshift({ temp: m.temp, hum: m.hum, ts: m.ts }); ctx.recientes.length = Math.min(ctx.recientes.length, 12);
  return { idon, res, flags: atascado ? flags | 8 : flags, alertas: al, lluvia24h: ctx.l24, lluvia7d: Number.isFinite(l7) ? l7 : null, lluvia14d: Number.isFinite(l14) ? l14 : null, tmed24: tmed, hmed24: hmed };
}
async function guardarSensor(pool, m, d) {
  const n = (x) => (Number.isFinite(x) ? x : null);
  try {
    await pool.request()
      .input('dev', sql.NVarChar(32), m.deviceId).input('dep', sql.NVarChar(20), m.departamento).input('seq', sql.BigInt, m.seq).input('ts', sql.DateTime2(0), new Date(m.ts))
      .input('t', sql.Decimal(4, 1), m.temp).input('h', sql.Decimal(4, 1), m.hum).input('p', sql.Decimal(5, 1), n(m.lluvia)).input('i', sql.Decimal(5, 1), d.idon)
      .input('sim', sql.Bit, !!m.sim).input('rssi', sql.SmallInt, Number.isFinite(m.rssi) ? Math.round(m.rssi) : null).input('up', sql.Int, Number.isFinite(m.uptime) ? Math.round(m.uptime) : null)
      .input('pres', sql.Decimal(6, 1), n(m.pres)).input('vi', sql.Decimal(4, 1), n(m.viento)).input('ra', sql.Decimal(4, 1), n(m.rafaga)).input('di', sql.SmallInt, Number.isFinite(m.dir) ? Math.round(m.dir) : null)
      .input('lux', sql.Int, Number.isFinite(m.lux) ? Math.round(m.lux) : null).input('uv', sql.Decimal(3, 1), n(m.uv)).input('tw', sql.Decimal(4, 1), n(m.tagua)).input('bat', sql.Decimal(3, 2), n(m.bat))
      .input('mun', sql.NVarChar(60), m.municipio || null).input('int', sql.Int, Number.isFinite(m.intervalo) ? Math.round(m.intervalo) : null)
      .input('fw', sql.NVarChar(12), m.fw ? String(m.fw).slice(0, 12) : null).input('fu', sql.NVarChar(80), typeof m.real === 'string' ? m.real.slice(0, 80) : null).input('cal', sql.SmallInt, d.flags)
      .query(`INSERT INTO dbo.Sensores (DeviceId, Departamento, Seq, Ts, TempC, HumPct, LluviaMm, Idoneidad, Simulado, Rssi, UptimeS, PresHpa, VientoMs, RafagaMs, VientoDir, Lux, UvIndex, TAguaC, BatV, Municipio, IntervaloS, Fw, Fuentes, Calidad)
              SELECT @dev, @dep, @seq, @ts, @t, @h, @p, @i, @sim, @rssi, @up, @pres, @vi, @ra, @di, @lux, @uv, @tw, @bat, @mun, @int, @fw, @fu, @cal
              WHERE NOT EXISTS (SELECT 1 FROM dbo.Sensores WHERE DeviceId = @dev AND Ts = @ts AND Seq = @seq)`);
    return true;
  } catch (err) { if (!ERR_DUPLICADO.includes(err.number)) throw err; return false; }
}
async function guardarAlertas(pool, m, alertas) {
  const nuevas = [];
  for (const a of alertas) {
    const r = await pool.request().input('dev', sql.NVarChar(32), m.deviceId).input('tipo', sql.NVarChar(24), a.tipo).input('dep', sql.NVarChar(20), m.departamento)
      .input('sev', sql.NVarChar(8), a.severidad).input('msg', sql.NVarChar(300), a.mensaje).input('ts', sql.DateTime2(0), new Date(m.ts))
      .query(`INSERT INTO dbo.Alertas (DeviceId, Departamento, Tipo, Severidad, Mensaje, Ts)
              SELECT @dev, @dep, @tipo, @sev, @msg, @ts WHERE NOT EXISTS (SELECT 1 FROM dbo.Alertas WHERE DeviceId = @dev AND Tipo = @tipo AND Ts > DATEADD(HOUR, -6, @ts))`);
    if (r.rowsAffected[0]) nuevas.push(a);
  }
  return nuevas;
}
async function avisarRiesgo(pool, dep, f, extraDevice, context) {
  const r = await pool.request().input('d', sql.NVarChar(20), dep).query(`SELECT DISTINCT DeviceId FROM dbo.Sensores WHERE Departamento = @d AND Ts > DATEADD(HOUR, -72, SYSUTCDATETIME()) AND Simulado = 0`);
  const ids = new Set(r.recordset.map((x) => x.DeviceId)); if (extraDevice && !String(extraDevice).startsWith('SIM-')) ids.add(extraDevice);
  for (const id of ids) {
    try { await enviarRiesgo(id, dep, f); context.log(`C2D riesgo -> ${id}: nivel ${f.nivel}`); } catch (e) { context.error(`C2D a ${id}: ${e.message}`); }
  }
}
async function procesarCasos(pool, m, context, publicar) {
  const dep = m.departamento, S = await cargarSerie(pool, sql, dep);
  const fecha = m.fecha || E.addDays(S.fecha[S.fecha.length - 1], 7);
  const rechazar = async (motivo) => { context.warn(`Casos rechazados (${dep} ${fecha}): ${motivo}`); await publicar({ tipo: 'rechazo', departamento: dep, fecha, motivo }); };
  if (fecha <= ultimaBase(dep)) return rechazar(`esa semana ya esta en la serie historica (hasta ${ultimaBase(dep)})`);
  const r = E.ingest(S, { departamento: dep, fecha, casos: m.casos }, DEPS);
  if (!r.ok) return rechazar(r.msg);
  await pool.request().input('dep', sql.NVarChar(20), dep).input('f', sql.VarChar(10), fecha).input('c', sql.Int, m.casos).input('dev', sql.NVarChar(32), m.deviceId)
    .input('av', sql.NVarChar(200), r.tipo === 'AVISO' ? r.msg.slice(0, 200) : null)
    .query(`MERGE dbo.CasosSemanales WITH (HOLDLOCK) AS t
            USING (SELECT @dep AS Departamento, CONVERT(date, @f) AS Fecha) AS s ON t.Departamento = s.Departamento AND t.Fecha = s.Fecha
            WHEN MATCHED THEN UPDATE SET Casos = @c, DeviceId = @dev, RecibidoEn = SYSUTCDATETIME(), Aviso = @av
            WHEN NOT MATCHED THEN INSERT (Departamento, Fecha, Casos, DeviceId, Aviso) VALUES (@dep, CONVERT(date, @f), @c, @dev, @av);`);
  const f = E.forecast(S);
  await pool.request().input('dep', sql.NVarChar(20), dep).input('o', sql.VarChar(10), f.origen).input('t', sql.VarChar(10), f.objetivo)
    .input('c', sql.Float, f.casos).input('lo', sql.Float, f.lo).input('hi', sql.Float, f.hi).input('n', sql.TinyInt, f.nivel).input('p', sql.Float, f.prob)
    .query(`INSERT INTO dbo.Pronosticos (Departamento, Origen, Objetivo, CasosEsperados, Lo80, Hi80, Nivel, ProbBrote) VALUES (@dep, CONVERT(date, @o), CONVERT(date, @t), @c, @lo, @hi, @n, @p)`);
  context.log(`Casos ${dep} ${fecha}: ${m.casos} -> pronostico ${Math.round(f.casos)} (nivel ${f.nivel}, prob ${f.prob.toFixed(2)})`);
  await publicar({ tipo: 'casos', departamento: dep, fecha, casos: m.casos, dispositivo: m.deviceId, aviso: r.tipo === 'AVISO' ? r.msg : null });
  await avisarRiesgo(pool, dep, f, m.deviceId, context);
}
async function procesarHola(pool, m, context) {
  if (String(m.deviceId).startsWith('SIM-')) return;
  const S = await cargarSerie(pool, sql, m.departamento), f = E.forecast(S);
  try { await enviarRiesgo(m.deviceId, m.departamento, f); context.log(`Hola de ${m.deviceId}: riesgo nivel ${f.nivel} enviado`); } catch (e) { context.error(`C2D a ${m.deviceId}: ${e.message}`); }
}
/** Procesa una lista de mensajes ya validados. publicar(obj) envia a Web PubSub. */
async function procesarLote(pool, cola, context, publicar) {
  const ctxs = {}, ultimo = {};
  cola.sort((a, b) => (a.tipo === 'sensor' && b.tipo === 'sensor' ? new Date(a.ts) - new Date(b.ts) : 0));
  for (const m of cola) {
    if (m.tipo === 'sensor') {
      const ctx = ctxs[m.deviceId] = ctxs[m.deviceId] || await cargarContexto(pool, m.deviceId, new Date(m.ts));
      const d = derivar(m, ctx); const nuevo = await guardarSensor(pool, m, d);
      const nuevas = nuevo ? await guardarAlertas(pool, m, d.alertas) : [];
      ultimo[m.deviceId] = { ...m, idoneidad: +d.idon.toFixed(1), lluvia24h: +d.lluvia24h.toFixed(1), lluvia7d: d.lluvia7d == null ? null : +d.lluvia7d.toFixed(1), lluvia14d: d.lluvia14d == null ? null : +d.lluvia14d.toFixed(1),
        eip: d.res.eip == null ? null : +d.res.eip.toFixed(1), criaderos: +d.res.criaderos.toFixed(0), compuesto: +d.res.compuesto.toFixed(0), nivelAmb: d.res.nivel, calidad: d.flags, alertas: nuevas };
    } else if (m.tipo === 'casos') await procesarCasos(pool, m, context, publicar);
    else await procesarHola(pool, m, context);
  }
  for (const m of Object.values(ultimo)) await publicar(m);
  return Object.keys(ultimo).length;
}
module.exports = { clasificar, cargarContexto, derivar, guardarSensor, guardarAlertas, procesarLote };
