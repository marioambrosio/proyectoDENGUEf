-- Radar del Dengue v2: estacion meteorologica. Ejecutar UNA vez (es idempotente) en el editor de consultas de Azure SQL, DESPUES de 00_esquemaSQL.sql.
-- Si el editor no acepta varios lotes, ejecuta cada bloque separado por la linea "-- ===" por separado.

-- === 1) Nuevas columnas de la lectura (las filas antiguas quedan con NULL)
IF COL_LENGTH('dbo.Sensores', 'PresHpa') IS NULL
  ALTER TABLE dbo.Sensores ADD
    PresHpa    DECIMAL(6,1) NULL,      -- presion de la estacion (hPa)
    VientoMs   DECIMAL(4,1) NULL,      -- viento medio del intervalo (m/s)
    RafagaMs   DECIMAL(4,1) NULL,      -- racha maxima (m/s)
    VientoDir  SMALLINT     NULL,      -- direccion de la que sopla (grados, 0 = norte)
    Lux        INT          NULL,      -- luz ambiental
    UvIndex    DECIMAL(3,1) NULL,
    TAguaC     DECIMAL(4,1) NULL,      -- temperatura del agua de la ovitrampa (criadero artificial)
    BatV       DECIMAL(3,2) NULL,      -- bateria (V)
    Municipio  NVARCHAR(60) NULL,
    IntervaloS INT          NULL,      -- cada cuantos segundos envia el nodo; LluviaMm es la lluvia caida EN ese intervalo
    Fw         NVARCHAR(12) NULL,
    Fuentes    NVARCHAR(80) NULL,      -- sensores reales (p. ej. "bme280,lluvia"); vacio = todo simulado
    Calidad    SMALLINT     NULL;      -- bits: 1 racha<viento, 2 salto de temperatura, 4 humedad saturada con calor, 8 sensor atascado
-- ===
-- 2) Alertas ambientales y de calidad de datos
IF OBJECT_ID('dbo.Alertas') IS NULL
CREATE TABLE dbo.Alertas (
  Id           BIGINT IDENTITY(1,1) PRIMARY KEY,
  Departamento NVARCHAR(20)  NOT NULL,
  DeviceId     NVARCHAR(32)  NOT NULL,
  Tipo         NVARCHAR(24)  NOT NULL,       -- LLUVIA_INTENSA, CALOR, FRENTE_FRIO, BATERIA_BAJA, SENSOR_ATASCADO
  Severidad    NVARCHAR(8)   NOT NULL,       -- baja, media, alta
  Mensaje      NVARCHAR(300) NOT NULL,
  Ts           DATETIME2(0)  NOT NULL
);
-- ===
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Alertas_Dev_Tipo_Ts')
  CREATE INDEX IX_Alertas_Dev_Tipo_Ts ON dbo.Alertas (DeviceId, Tipo, Ts DESC);
-- ===
-- 3) Resumen por hora (se conserva; las lecturas crudas se borran a los 14 dias para no llenar los 32 MB de la base gratuita)
IF OBJECT_ID('dbo.SensoresHora') IS NULL
CREATE TABLE dbo.SensoresHora (
  DeviceId     NVARCHAR(32) NOT NULL,
  Departamento NVARCHAR(20) NOT NULL,
  Hora         DATETIME2(0) NOT NULL,        -- inicio de la hora (UTC)
  N            INT          NOT NULL,
  TempMed FLOAT NULL, TempMin DECIMAL(4,1) NULL, TempMax DECIMAL(4,1) NULL, HumMed FLOAT NULL, PresMed FLOAT NULL,
  LluviaMm DECIMAL(6,1) NULL, VientoMed FLOAT NULL, RafagaMax DECIMAL(4,1) NULL, LuxMed FLOAT NULL, UvMax DECIMAL(3,1) NULL,
  TAguaMed FLOAT NULL, BatMin DECIMAL(3,2) NULL, IdonMed FLOAT NULL, Simulado BIT NOT NULL DEFAULT 0,
  CONSTRAINT PK_SensoresHora PRIMARY KEY (DeviceId, Hora)
);
-- ===
SELECT COL_LENGTH('dbo.Sensores', 'PresHpa') AS columnas_nuevas, OBJECT_ID('dbo.Alertas') AS tabla_alertas, OBJECT_ID('dbo.SensoresHora') AS tabla_horas;
