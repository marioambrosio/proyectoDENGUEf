-- Esquema del Radar del Dengue (Azure SQL). Ejecutar completo, una sola vez.
-- Reemplaza al esquema dbo.Lecturas (signos vitales) del proyecto anterior.

-- 1) Lecturas ambientales del ESP (temperatura, humedad, indice de idoneidad para Aedes)
CREATE TABLE dbo.Sensores (
  Id           BIGINT IDENTITY(1,1) PRIMARY KEY,
  DeviceId     NVARCHAR(32)  NOT NULL,
  Departamento NVARCHAR(20)  NOT NULL,
  Seq          BIGINT        NOT NULL,
  Ts           DATETIME2(0)  NOT NULL,                      -- hora del dispositivo (UTC)
  RecibidoEn   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
  TempC        DECIMAL(4,1)  NOT NULL,
  HumPct       DECIMAL(4,1)  NOT NULL,
  LluviaMm     DECIMAL(5,1)  NULL,                          -- NULL si el nodo no mide lluvia
  Idoneidad    DECIMAL(5,1)  NULL,                          -- 0-100, descriptivo (no predice casos)
  Simulado     BIT           NOT NULL DEFAULT 0,            -- 1 = valores simulados (sin sensor)
  Rssi         SMALLINT      NULL,
  UptimeS      INT           NULL
);
CREATE UNIQUE INDEX UX_Sensores_Dev_Ts_Seq ON dbo.Sensores (DeviceId, Ts, Seq);
CREATE INDEX IX_Sensores_Dep_Ts ON dbo.Sensores (Departamento, Ts DESC);

-- 2) Casos semanales notificados por el ESP (una fila por departamento y semana).
--    La serie historica 2013-2025 viaja dentro de la Function; aqui solo van las semanas nuevas.
CREATE TABLE dbo.CasosSemanales (
  Id           BIGINT IDENTITY(1,1) PRIMARY KEY,
  Departamento NVARCHAR(20)  NOT NULL,
  Fecha        DATE          NOT NULL,                      -- domingo de inicio de la semana epidemiologica
  Casos        INT           NOT NULL,
  DeviceId     NVARCHAR(32)  NULL,
  RecibidoEn   DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
  Aviso        NVARCHAR(200) NULL                           -- p. ej. posible sub-reporte
);
CREATE UNIQUE INDEX UX_Casos_Dep_Fecha ON dbo.CasosSemanales (Departamento, Fecha);

-- 3) Historial de pronosticos calculados en la nube (para Power BI y para la baliza del ESP)
CREATE TABLE dbo.Pronosticos (
  Id             BIGINT IDENTITY(1,1) PRIMARY KEY,
  Departamento   NVARCHAR(20) NOT NULL,
  Origen         DATE         NOT NULL,                     -- ultima semana con datos
  Objetivo       DATE         NOT NULL,                     -- semana pronosticada (origen + 4 semanas)
  CasosEsperados FLOAT        NOT NULL,
  Lo80           FLOAT        NOT NULL,
  Hi80           FLOAT        NOT NULL,
  Nivel          TINYINT      NOT NULL,                     -- 0 bajo, 1 medio, 2 alto
  ProbBrote      FLOAT        NOT NULL,
  CalculadoEn    DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX IX_Pron_Dep ON dbo.Pronosticos (Departamento, Id DESC);

SELECT (SELECT COUNT(*) FROM dbo.Sensores) AS sensores,
       (SELECT COUNT(*) FROM dbo.CasosSemanales) AS casos,
       (SELECT COUNT(*) FROM dbo.Pronosticos) AS pronosticos;
