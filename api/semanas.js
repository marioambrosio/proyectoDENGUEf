'use strict';
const { wrap, hasSql, getSql, getPool, casos2026 } = require('./_lib/backend');

module.exports = wrap(async (req, res) => {
  const desde = (req.query && req.query.desde) || '2000-01-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
    return res.status(400).json({ error: 'desde debe ser AAAA-MM-DD' });
  }
  if (!hasSql()) {
    const datos = casos2026.filter((r) => r.fecha > desde);
    return res.status(200).json({ total: datos.length, datos });
  }
  const sql = getSql();
  const pool = await getPool();
  const r = await pool.request().input('d', sql.VarChar(10), desde)
    .query(`SELECT Departamento AS departamento, CONVERT(varchar(10), Fecha, 23) AS fecha, Casos AS casos, DeviceId AS dispositivo, Aviso AS aviso
            FROM dbo.CasosSemanales WHERE Fecha > CONVERT(date, @d) ORDER BY Fecha, Departamento`);
  res.status(200).json({ total: r.recordset.length, datos: r.recordset });
});
