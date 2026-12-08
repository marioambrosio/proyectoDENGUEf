'use strict';
// Conexion a RDS SQL Server en AWS.
// Variables de entorno requeridas:
//   SQL_SERVER   - endpoint de la RDS, p. ej. radar.xxxx.us-east-1.rds.amazonaws.com
//   SQL_DATABASE - nombre de la base, p. ej. radar_dengue
//   SQL_USER     - usuario SQL
//   SQL_PASSWORD - contraseña (guarda en Secrets Manager o como variable cifrada de Lambda)
const sql = require('mssql');

let poolPromise;

function getPool() {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool({
      server: process.env.SQL_SERVER,
      database: process.env.SQL_DATABASE,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      options: {
        encrypt: true,
        trustServerCertificate: false,
        // RDS con certificado oficial de AWS: no necesita trustServerCertificate=true
      },
      pool: { max: 4, min: 0, idleTimeoutMillis: 30000 },
      connectionTimeout: 30000,
      requestTimeout: 30000
    });
    pool.on('error', () => { poolPromise = undefined; });
    poolPromise = pool.connect().catch((err) => { poolPromise = undefined; throw err; });
  }
  return poolPromise;
}

async function resetPool() {
  const p = poolPromise;
  poolPromise = undefined;
  if (p) {
    try { (await p).close(); } catch (e) { /* ya estaba caido */ }
  }
}

module.exports = { sql, getPool, resetPool };
