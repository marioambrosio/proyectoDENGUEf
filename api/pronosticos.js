'use strict';
const { wrap, hasSql, getPool, limpiar, simPronosticos } = require('./_lib/backend');

module.exports = wrap(async (_req, res) => {
  if (!hasSql()) return res.status(200).json({ datos: simPronosticos() });
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT Departamento AS departamento, CONVERT(varchar(10), Origen, 23) AS origen, CONVERT(varchar(10), Objetivo, 23) AS objetivo,
           CasosEsperados AS casos, Lo80 AS lo, Hi80 AS hi, Nivel AS nivel, ProbBrote AS prob, CalculadoEn AS calculadoEn
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY Departamento ORDER BY Id DESC) AS rn FROM dbo.Pronosticos) x WHERE rn = 1 ORDER BY Departamento`);
  res.status(200).json({ datos: r.recordset.map(limpiar) });
});
