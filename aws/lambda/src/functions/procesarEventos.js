'use strict';
// Lambda: procesa mensajes del ESP via AWS IoT Core Rule -> Lambda
// El Rule envía el payload JSON directamente como event (no hay wrapper extra).
// Variables de entorno: SQL_SERVER, SQL_DATABASE, SQL_USER, SQL_PASSWORD
//                       APIGW_WS_ENDPOINT, APIGW_WS_TABLE

const { getPool, resetPool } = require('../lib/db');
const { clasificar, procesarLote } = require('../lib/ingesta');
const { publicarWS } = require('../lib/ws');

exports.handler = async (event) => {
  // IoT Rule puede mandar un objeto solo o un array.
  // Lo normalizamos a array igual que Azure mandaba el lote.
  const eventos = Array.isArray(event) ? event : [event];

  const { cola, descartados } = clasificar(eventos, console);
  console.log(`Lote IoT: ${eventos.length} recibidos, ${cola.length} validos, ${descartados} descartados`);
  if (!cola.length) return { ok: true };

  try {
    const pool = await getPool();
    await procesarLote(pool, cola, console, publicarWS);
    return { ok: true };
  } catch (err) {
    await resetPool();
    console.error(`procesarEventos: ${err.message}`);
    throw err;   // Lambda reintenta automaticamente
  }
};
