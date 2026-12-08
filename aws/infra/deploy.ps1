# deploy.ps1 - Despliega el Radar del Dengue en AWS con un solo comando
# Uso: .\deploy.ps1 -SqlServer "radar.xxxx.us-east-1.rds.amazonaws.com" -SqlPassword "TuPassword"
# Requisitos: AWS CLI, AWS SAM CLI (winget install Amazon.SAM-CLI)

param(
  [Parameter(Mandatory)][string]$SqlServer,
  [Parameter(Mandatory)][string]$SqlPassword,
  [string]$SqlUser     = "radar_app",
  [string]$SqlDatabase = "radar_dengue",
  [string]$Region      = "us-east-1",
  [string]$Stack       = "radar-dengue",
  [string]$Bucket      = "",           # dejar vacio la primera vez (SAM lo crea)
  [string]$SubnetIds   = "",           # requerido si la RDS esta en VPC
  [string]$SgIds       = "",           # requerido si la RDS esta en VPC
  [string]$SimularRed  = "1"
)

$ErrorActionPreference = "Stop"

# Instalar dependencias de Lambda
Write-Host "Instalando dependencias npm..."
Push-Location "$PSScriptRoot\..\lambda"
npm install --omit=dev
Pop-Location

# Construir con SAM
Write-Host "Construyendo con SAM..."
sam build --template "$PSScriptRoot\template.yaml" --region $Region

# Parametros
$params = @(
  "SqlServer=$SqlServer",
  "SqlDatabase=$SqlDatabase",
  "SqlUser=$SqlUser",
  "SqlPassword=$SqlPassword",
  "SimularRed=$SimularRed"
)
if ($SubnetIds) { $params += "VpcSubnetIds=$SubnetIds" }
if ($SgIds)     { $params += "VpcSecurityGroupIds=$SgIds" }

$bucketArg = if ($Bucket) { "--s3-bucket $Bucket" } else { "--resolve-s3" }

# Desplegar
Write-Host "Desplegando stack $Stack en $Region..."
$paramStr = ($params | ForEach-Object { "ParameterKey=$($_.Split('=')[0]),ParameterValue=$($_.Split('=',2)[1])" }) -join " "
sam deploy `
  --template-file .aws-sam\build\template.yaml `
  --stack-name $Stack `
  --region $Region `
  --capabilities CAPABILITY_IAM `
  $bucketArg `
  --parameter-overrides $paramStr `
  --no-confirm-changeset

Write-Host ""
Write-Host "Despliegue completo. Copia las URLs de arriba a web-radar/config.js"
