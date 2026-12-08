// En Vercel (y desarrollo local HTTP) apunta a las Serverless Functions en /api.
// Si se abre index.html directamente desde disco (file://), usa el modo demostracion local.
// Si prefieres usar AWS API Gateway, reemplaza "/api" por tu ApiUrl de CloudFormation.
window.APP_CONFIG = {
  API_BASE: typeof location !== "undefined" && location.protocol === "file:" ? "" : "/api"
};
