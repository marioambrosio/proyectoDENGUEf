'use strict';
const { wrap, hasSql, getSql, getPool, DEPS, ELEGIR, limpiar, simSerieHoras } = require('./_lib/backend');

module.exports = wrap(async (req, res) => {
  const q = req.query || {};
  const dep = q.departamento;
  const horas = Math.min(Math.max(parseInt(q.horas || '48', 10) || 48, 1), 720);
  if (!DEPS.includes(dep)) return res.status(400).json({ error: 'departamento requerido y valido' });
  if (!hasSql()) return res.status(200).json(simSerieHoras(dep, horas));

  const sql = getSql();
  const pool = await getPool();
  const r = await pool.request().input('d', sql.NVarChar(20), dep).input('h', sql.Int, horas)
    .query(`SELECT TOP 1 DeviceId AS v FROM dbo.Sensores WHERE Departamento = @d ${ELEGIR}`);
  const dev = (r.recordset[0] || {}).v;
  if (!dev) return res.status(200).json({ deviceId: null, datos: [] });
  const s = await pool.request().input('v', sql.NVarChar(32), dev).input('h', sql.Int, horas).query(`
    SELECT Hora AS hora, TempMed AS temp, TempMin AS tmin, TempMax AS tmax, HumMed AS hum, PresMed AS pres, LluviaMm AS lluvia, VientoMed AS viento, RafagaMax AS rafaga, LuxMed AS lux, TAguaMed AS tagua, IdoneidadMed AS idoneidad FROM dbo.SensoresHora
      WHERE DeviceId = @v AND Hora > DATEADD(HOUR, -@h, SYSUTCDATETIME()) AND Hora < DATEADD(HOUR, DATEDIFF(HOUR, 0, SYSUTCDATETIME()) - 3, 0)
    UNION ALL
    SELECT DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0), AVG(CAST(TempC AS FLOAT)), MIN(TempC), MAX(TempC), AVG(CAST(HumPct AS FLOAT)), AVG(CAST(PresHpa AS FLOAT)), SUM(LluviaMm), AVG(CAST(VientoMs AS FLOAT)), MAX(RafagaMs), AVG(CAST(Lux AS FLOAT)), AVG(CAST(TAguaC AS FLOAT)), AVG(CAST(Idoneidad AS FLOAT))
      FROM dbo.Sensores WHERE DeviceId = @v AND Ts >= DATEADD(HOUR, DATEDIFF(HOUR, 0, SYSUTCDATETIME()) - 3, 0) GROUP BY DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0)
    ORDER BY hora`);
  res.status(200).json({ deviceId: dev, horas, datos: s.recordset.map(limpiar) });
});
