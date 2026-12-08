'use strict';
const { wrap, hasSql, getSql, getPool, DEPS, limpiar, simEstacion } = require('./_lib/backend');

module.exports = wrap(async (req, res) => {
  const horas = Math.min(Math.max(parseInt((req.query && req.query.horas) || '72', 10) || 72, 1), 720);
  if (!hasSql()) {
    const datos = DEPS.flatMap((dep) => {
      const e = simEstacion(dep);
      return e.alertas.map((a) => ({ departamento: dep, deviceId: e.lectura.deviceId, ...a }));
    });
    return res.status(200).json({ total: datos.length, datos });
  }
  const sql = getSql();
  const pool = await getPool();
  const r = await pool.request().input('h', sql.Int, horas)
    .query(`SELECT TOP 100 Departamento AS departamento, DeviceId AS deviceId, Tipo AS tipo, Severidad AS severidad, Mensaje AS mensaje, Ts AS ts FROM dbo.Alertas WHERE Ts > DATEADD(HOUR, -@h, SYSUTCDATETIME()) ORDER BY Ts DESC`);
  res.status(200).json({ total: r.recordset.length, datos: r.recordset.map(limpiar) });
});
