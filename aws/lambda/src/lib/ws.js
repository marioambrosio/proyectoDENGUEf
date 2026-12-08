'use strict';
// Publicador WebSocket via API Gateway WebSocket + DynamoDB de conexiones.
// Reemplaza al WebPubSubServiceClient de Azure.
//
// Variables de entorno:
//   APIGW_WS_ENDPOINT  - https://xxxx.execute-api.us-east-1.amazonaws.com/prod
//   APIGW_WS_TABLE     - nombre de la tabla DynamoDB (clave: connectionId)

const { ApiGatewayManagementApiClient, PostToConnectionCommand, DeleteConnectionCommand } = require('@aws-sdk/client-apigatewaymanagementapi');
const { DynamoDBClient, ScanCommand, DeleteItemCommand } = require('@aws-sdk/client-dynamodb');

let apigwClient;
const dynamo = new DynamoDBClient({});

function getApigw() {
  if (!apigwClient) {
    const endpoint = process.env.APIGW_WS_ENDPOINT;
    if (!endpoint) return null;
    apigwClient = new ApiGatewayManagementApiClient({ endpoint });
  }
  return apigwClient;
}

// Publica obj (como JSON) a todas las conexiones WebSocket activas
async function publicarWS(obj) {
  const apigw = getApigw();
  const tabla = process.env.APIGW_WS_TABLE;
  if (!apigw || !tabla) return;   // WebSocket no configurado: no es error

  const data = Buffer.from(JSON.stringify(obj));

  // Obtener todas las conexiones activas
  let conexiones = [];
  try {
    const r = await dynamo.send(new ScanCommand({ TableName: tabla, ProjectionExpression: 'connectionId' }));
    conexiones = (r.Items || []).map((i) => i.connectionId.S);
  } catch (e) {
    console.error(`ws.js: no se pudo leer DynamoDB: ${e.message}`);
    return;
  }

  // Publicar a cada conexion; borrar las que ya cerraron
  await Promise.all(conexiones.map(async (cid) => {
    try {
      await apigw.send(new PostToConnectionCommand({ ConnectionId: cid, Data: data }));
    } catch (e) {
      if (e.statusCode === 410) {
        // Conexion cerrada: limpiar de DynamoDB
        await dynamo.send(new DeleteItemCommand({ TableName: tabla, Key: { connectionId: { S: cid } } })).catch(() => {});
      } else {
        console.error(`ws.js: PostToConnection ${cid}: ${e.message}`);
      }
    }
  }));
}

module.exports = { publicarWS };
