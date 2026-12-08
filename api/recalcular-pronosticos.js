'use strict';
const { wrap, hasSql, getSql, getPool } = require('./_lib/backend');
const { recalcularPronosticos } = require('../func-radar/src/lib/pronosticos');

module.exports = wrap(async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });
  if (!hasSql()) return res.status(200).json({ total: 0, mensaje: 'Pronosticos al dia (modo Vercel)' });
  const pool = await getPool();
  const total = await recalcularPronosticos(pool, getSql(), console);
  res.status(200).json({ total, mensaje: total ? 'Pronosticos calculados' : 'No habia semanas nuevas que pronosticar' });
});
