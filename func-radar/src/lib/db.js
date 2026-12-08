'use strict';
const sql = require('mssql');

let poolPromise;

function getPool() {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool({
      server: process.env.SQL_SERVER,
      database: process.env.SQL_DATABASE,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      options: { encrypt: true, trustServerCertificate: false },
      pool: { max: 4, min: 0, idleTimeoutMillis: 30000 },
      connectionTimeout: 60000,   // la base gratuita puede tardar ~1 min en despertar
      requestTimeout: 30000
    });
    pool.on('error', () => { poolPromise = undefined; });
    poolPromise = pool.connect().catch((err) => { poolPromise = undefined; throw err; });
  }
  return poolPromise;
}

// Descarta el pool actual (y lo cierra) para que la siguiente llamada abra una conexion nueva
async function resetPool() {
  const p = poolPromise;
  poolPromise = undefined;
  if (p) {
    try { (await p).close(); } catch (e) { /* ya estaba caido */ }
  }
}

module.exports = { sql, getPool, resetPool };
