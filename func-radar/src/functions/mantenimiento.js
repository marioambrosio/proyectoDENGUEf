'use strict';
// Cada hora: resume las lecturas en SensoresHora y borra las crudas de mas de 14 dias (la base gratuita tiene solo 32 MB).
const { app } = require('@azure/functions');
const { sql, getPool, resetPool } = require('../lib/db');
const { recalcularPronosticos } = require('../lib/pronosticos');

app.timer('mantenimiento', {
  schedule: '0 5 * * * *',
  handler: async (_t, context) => {
    try {
      const pool = await getPool();
      await pool.request().query(`
        MERGE dbo.SensoresHora AS t USING (
          SELECT DeviceId, Departamento, DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0) AS Hora, COUNT(*) AS N, AVG(CAST(TempC AS FLOAT)) AS TempMed, MIN(TempC) AS TempMin, MAX(TempC) AS TempMax,
                 AVG(CAST(HumPct AS FLOAT)) AS HumMed, AVG(CAST(PresHpa AS FLOAT)) AS PresMed, SUM(LluviaMm) AS LluviaMm, AVG(CAST(VientoMs AS FLOAT)) AS VientoMed, MAX(RafagaMs) AS RafagaMax,
                 AVG(CAST(Lux AS FLOAT)) AS LuxMed, MAX(UvIndex) AS UvMax, AVG(CAST(TAguaC AS FLOAT)) AS TAguaMed, MIN(BatV) AS BatMin, AVG(CAST(Idoneidad AS FLOAT)) AS IdonMed, MAX(CAST(Simulado AS INT)) AS Simulado
          FROM dbo.Sensores WHERE Ts >= DATEADD(HOUR, -6, SYSUTCDATETIME()) GROUP BY DeviceId, Departamento, DATEADD(HOUR, DATEDIFF(HOUR, 0, Ts), 0)) AS s
        ON t.DeviceId = s.DeviceId AND t.Hora = s.Hora
        WHEN MATCHED THEN UPDATE SET N = s.N, TempMed = s.TempMed, TempMin = s.TempMin, TempMax = s.TempMax, HumMed = s.HumMed, PresMed = s.PresMed, LluviaMm = s.LluviaMm, VientoMed = s.VientoMed, RafagaMax = s.RafagaMax, LuxMed = s.LuxMed, UvMax = s.UvMax, TAguaMed = s.TAguaMed, BatMin = s.BatMin, IdonMed = s.IdonMed
        WHEN NOT MATCHED THEN INSERT (DeviceId, Departamento, Hora, N, TempMed, TempMin, TempMax, HumMed, PresMed, LluviaMm, VientoMed, RafagaMax, LuxMed, UvMax, TAguaMed, BatMin, IdonMed, Simulado)
          VALUES (s.DeviceId, s.Departamento, s.Hora, s.N, s.TempMed, s.TempMin, s.TempMax, s.HumMed, s.PresMed, s.LluviaMm, s.VientoMed, s.RafagaMax, s.LuxMed, s.UvMax, s.TAguaMed, s.BatMin, s.IdonMed, s.Simulado);`);
      const r = await pool.request().query(`DELETE TOP (5000) FROM dbo.Sensores WHERE Ts < DATEADD(DAY, -14, SYSUTCDATETIME()); DELETE FROM dbo.Alertas WHERE Ts < DATEADD(DAY, -60, SYSUTCDATETIME());`);
      context.log(`Mantenimiento: horas resumidas; filas crudas borradas: ${r.rowsAffected[0]}`);
      // Pronosticos de las semanas cargadas directamente en SQL (caso 02_subir_casos_2026.sql): sin esto, la carga masiva nunca se pronostica
      const n = await recalcularPronosticos(pool, sql, context);
      if (n) context.log(`Mantenimiento: ${n} pronostico(s) nuevo(s) calculado(s)`);
    } catch (err) { await resetPool(); context.error(`mantenimiento: ${err.message}`); }
  }
});
