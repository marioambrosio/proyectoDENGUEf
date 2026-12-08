'use strict';
// Recorre las semanas nuevas de dbo.CasosSemanales (historico del cuaderno + cargas masivas como
// sql/02_subir_casos_2026.sql) y guarda en dbo.Pronosticos un pronostico por semana de origen.
// Asi el historico 2026 queda calculado aunque los casos no hayan llegado por el IoT Hub.
const { E, DEPS, base, cargarSerie } = require('./serie');

const INSERT = `INSERT INTO dbo.Pronosticos (Departamento, Origen, Objetivo, CasosEsperados, Lo80, Hi80, Nivel, ProbBrote)
                VALUES (@dep, CONVERT(date, @o), CONVERT(date, @t), @c, @lo, @hi, @n, @p)`;

/** Calcula (si hace falta) los pronosticos de todas las semanas posteriores al ultimo origen guardado.
 *  Devuelve el total de filas nuevas insertadas en dbo.Pronosticos. */
async function recalcularPronosticos(pool, sql, context) {
  const log = (m) => (context && context.log ? context.log(m) : console.log(m));
  let total = 0;
  for (const dep of DEPS) {
    const nBase = base.series[dep].fecha.length;                 // primera semana nueva = indice nBase
    const r = await pool.request().input('d', sql.NVarChar(20), dep)
      .query('SELECT CONVERT(varchar(10), MAX(Origen), 23) AS ultima FROM dbo.Pronosticos WHERE Departamento = @d');
    const ultima = (r.recordset[0] && r.recordset[0].ultima) || base.series[dep].fecha[nBase - 1];
    const S = await cargarSerie(pool, sql, dep);
    let nuevos = 0;
    for (let i = nBase; i < S.fecha.length; i++) {               // solo semanas nuevas (posteriores al historico)
      if (S.fecha[i] <= ultima) continue;                       // esa semana de origen ya fue pronosticada
      const f = E.forecast(S, i);
      await pool.request()
        .input('dep', sql.NVarChar(20), dep).input('o', sql.VarChar(10), f.origen).input('t', sql.VarChar(10), f.objetivo)
        .input('c', sql.Float, f.casos).input('lo', sql.Float, f.lo).input('hi', sql.Float, f.hi)
        .input('n', sql.TinyInt, f.nivel).input('p', sql.Float, f.prob)
        .query(INSERT);
      nuevos++;
    }
    if (nuevos) log(`Pronosticos ${dep}: ${nuevos} semana(s) nueva(s), ultima origen ${S.fecha[S.fecha.length - 1]}, objetivo ${E.addDays(S.fecha[S.fecha.length - 1], 28)}`);
    total += nuevos;
  }
  return total;
}

module.exports = { recalcularPronosticos };
