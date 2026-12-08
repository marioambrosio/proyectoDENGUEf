'use strict';
const { app } = require('@azure/functions');
const { WebPubSubServiceClient } = require('@azure/web-pubsub');
const { getPool, resetPool } = require('../lib/db');
const { clasificar, procesarLote } = require('../lib/ingesta');

let wps;
const getWps = () => (wps = wps || new WebPubSubServiceClient(process.env.WEBPUBSUB_CONNECTION, process.env.WEBPUBSUB_HUB || 'radar'));
const publicador = (context) => async (obj) => { try { await getWps().sendToAll(obj); } catch (e) { context.error(`Web PubSub: ${e.message}`); } };

app.eventHub('procesarEventos', {
  connection: 'IOTHUB_EVENTS_CONNECTION',
  eventHubName: '%IOTHUB_EVENTHUB_NAME%',
  consumerGroup: 'cg-function',
  cardinality: 'many',
  retry: { strategy: 'fixedDelay', maxRetryCount: 3, delayInterval: { seconds: 10 } },
  handler: async (eventos, context) => {
    const { cola, descartados } = clasificar(eventos, context);
    context.log(`Lote: ${eventos.length} recibidos, ${cola.length} validos, ${descartados} descartados`);
    if (!cola.length) return;
    try { await procesarLote(await getPool(), cola, context, publicador(context)); }
    catch (err) { await resetPool(); context.error(`Error al procesar el lote: ${err.message}`); throw err; }   // el reintento lo repite
  }
});
