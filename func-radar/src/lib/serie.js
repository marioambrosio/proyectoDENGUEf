'use strict';
// Serie de casos por departamento = historico del cuaderno (datos_base.json) + semanas nuevas de SQL.
const E = require('./engine');
const base = require('./datos_base.json');
E.init(base);
const DEPS = Object.keys(base.series);
const ultimaBase = (dep) => base.series[dep].fecha[base.series[dep].fecha.length - 1];

async function cargarSerie(pool, sql, dep) {
  const b = base.series[dep];
  const S = { fecha: b.fecha.slice(), anio: b.anio.slice(), sem: b.sem.slice(), casos: b.casos.slice(), pob: b.pob.slice() };
  const r = await pool.request()
    .input('d', sql.NVarChar(20), dep).input('f', sql.VarChar(10), ultimaBase(dep))
    .query('SELECT CONVERT(varchar(10), Fecha, 23) AS Fecha, Casos FROM dbo.CasosSemanales WHERE Departamento = @d AND Fecha > CONVERT(date, @f) ORDER BY Fecha');
  for (const row of r.recordset) E.ingest(S, { departamento: dep, fecha: row.Fecha, casos: row.Casos }, DEPS);
  return S;
}
module.exports = { E, DEPS, base, ultimaBase, cargarSerie };
