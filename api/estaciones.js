'use strict';
const { wrap, hasSql, getPool, DEPS, INTERVALO_S, enLinea, limpiar, simSlotSeg, simLectura } = require('./_lib/backend');

module.exports = wrap(async (_req, res) => {
  if (!hasSql()) {
    const ts = simSlotSeg();
    const edadS = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    const datos = DEPS.map((dep) => {
      const l = simLectura(dep, ts);
      return {
        deviceId: l.deviceId,
        departamento: dep,
        municipio: l.municipio,
        sim: true,
        bat: l.bat,
        rssi: l.rssi,
        fw: l.fw,
        real: l.real,
        intervalo: INTERVALO_S,
        ts: l.ts,
        edadS,
        lecturas24h: 288,
        online: enLinea(edadS, INTERVALO_S),
        completitud24h: 1
      };
    });
    return res.status(200).json({ total: datos.length, datos });
  }
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT x.DeviceId AS deviceId, x.Departamento AS departamento, x.Municipio AS municipio, x.Simulado AS sim, x.BatV AS bat, x.Rssi AS rssi, x.Fw AS fw, x.Fuentes AS real, x.IntervaloS AS intervalo, x.Ts AS ts,
           DATEDIFF(SECOND, x.RecibidoEn, SYSUTCDATETIME()) AS edadS, y.n24 AS lecturas24h
    FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY DeviceId ORDER BY Ts DESC, Id DESC) AS rn FROM dbo.Sensores WHERE Ts > DATEADD(DAY, -7, SYSUTCDATETIME())) x
    JOIN (SELECT DeviceId, COUNT(*) AS n24 FROM dbo.Sensores WHERE Ts > DATEADD(HOUR, -24, SYSUTCDATETIME()) GROUP BY DeviceId) y ON y.DeviceId = x.DeviceId WHERE x.rn = 1 ORDER BY x.Departamento, x.DeviceId`);
  const datos = r.recordset.map((f) => {
    const esperadas = Math.round(86400 / (f.intervalo || 30));
    return { ...limpiar(f), online: enLinea(f.edadS, f.intervalo), completitud24h: Math.min(1, +(f.lecturas24h / esperadas).toFixed(2)) };
  });
  res.status(200).json({ total: datos.length, datos });
});
