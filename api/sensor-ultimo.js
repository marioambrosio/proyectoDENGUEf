'use strict';
const { wrap, hasSql, getSql, getPool, DEPS, COLS, ELEGIR, enLinea, limpiar, simSlotSeg, simLectura } = require('./_lib/backend');

module.exports = wrap(async (req, res) => {
  const dep = req.query && req.query.departamento;
  if (dep && !DEPS.includes(dep)) return res.status(400).json({ error: 'departamento desconocido' });
  if (!hasSql()) {
    const ts = simSlotSeg();
    const lectura = simLectura(dep || 'Santa Cruz', ts);
    const edadS = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    return res.status(200).json({ online: enLinea(edadS, lectura.intervalo), edadSegundos: edadS, lectura });
  }
  const sql = getSql();
  const pool = await getPool();
  const r = await pool.request().input('d', sql.NVarChar(20), dep || null)
    .query(`SELECT TOP 1 ${COLS} FROM dbo.Sensores WHERE (@d IS NULL OR Departamento = @d) ${ELEGIR}`);
  const f = r.recordset[0];
  if (!f) return res.status(200).json({ online: false, lectura: null });
  const { edadS, ...lectura } = f;
  res.status(200).json({ online: enLinea(edadS, lectura.intervalo), edadSegundos: edadS, lectura: { ...limpiar(lectura), tipo: 'sensor' } });
});
