'use strict';
const { wrap, hasSql, getSql, getPool, A, DEPS, COLS, ELEGIR, enLinea, limpiar, simEstacion } = require('./_lib/backend');

module.exports = wrap(async (req, res) => {
  const dep = req.query && req.query.departamento;
  if (!DEPS.includes(dep)) return res.status(400).json({ error: 'departamento requerido y valido' });
  if (!hasSql()) return res.status(200).json(simEstacion(dep));

  const sql = getSql();
  const pool = await getPool();
  const u = await pool.request().input('d', sql.NVarChar(20), dep).query(`SELECT TOP 1 ${COLS} FROM dbo.Sensores WHERE Departamento = @d ${ELEGIR}`);
  const f = u.recordset[0];
  if (!f) return res.status(200).json({ online: false, lectura: null });
  const { edadS, ...lectura } = f;
  const g = await pool.request().input('v', sql.NVarChar(32), lectura.deviceId).input('d', sql.NVarChar(20), dep).query(`
    SELECT SUM(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN LluviaMm END) AS l24, SUM(CASE WHEN Ts > DATEADD(DAY, -7, SYSUTCDATETIME()) THEN LluviaMm END) AS l7, SUM(LluviaMm) AS l14,
           MIN(Ts) AS primero, AVG(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN CAST(TempC AS FLOAT) END) AS tmed, MIN(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN TempC END) AS tmin,
           MAX(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN TempC END) AS tmax, AVG(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN CAST(HumPct AS FLOAT) END) AS hmed,
           MAX(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN RafagaMs END) AS rafmax, COUNT(CASE WHEN Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) THEN 1 END) AS n24
    FROM dbo.Sensores WHERE DeviceId = @v AND Ts > DATEADD(DAY, -14, SYSUTCDATETIME());
    SELECT TOP 1 PresHpa AS p FROM dbo.Sensores WHERE DeviceId = @v AND Ts <= DATEADD(HOUR, -3, SYSUTCDATETIME()) AND PresHpa IS NOT NULL ORDER BY Ts DESC;
    SELECT TOP 10 Tipo AS tipo, Severidad AS severidad, Mensaje AS mensaje, Ts AS ts FROM dbo.Alertas WHERE Departamento = @d AND Ts > DATEADD(HOUR, -48, SYSUTCDATETIME()) ORDER BY Ts DESC;`);
  const a = g.recordsets[0][0] || {}, p3 = (g.recordsets[1] || [])[0], dias = a.primero ? Math.min(14, (Date.now() - new Date(a.primero)) / 86400000) : 0;
  const l7 = dias >= 1 ? (a.l7 || 0) * 7 / Math.min(7, dias) : null, l14 = dias >= 1 ? (a.l14 || 0) * 14 / Math.min(14, dias) : null;
  const resIdx = a.tmed != null ? A.resumen({ tmed24: a.tmed, hum24: a.hmed, lluvia7d: l7 == null ? NaN : l7, lluvia14d: l14 == null ? NaN : l14 }) : null;
  res.status(200).json({
    online: enLinea(edadS, lectura.intervalo),
    edadSegundos: edadS,
    lectura: { ...limpiar(lectura), tipo: 'sensor' },
    resumen: {
      lluvia24h: a.l24 || 0, lluvia7d: l7, lluvia14d: l14, tmed24: a.tmed, tmin24: a.tmin, tmax24: a.tmax, hum24: a.hmed, rafagaMax24: a.rafmax, lecturas24h: a.n24,
      presionTendencia3h: p3 && lectura.pres != null ? +(lectura.pres - p3.p).toFixed(1) : null,
      rocio: A.rocio(+lectura.temp, +lectura.hum),
      sensacion: A.indiceCalor(+lectura.temp, +lectura.hum)
    },
    indices: resIdx,
    alertas: g.recordsets[2].map(limpiar)
  });
});
