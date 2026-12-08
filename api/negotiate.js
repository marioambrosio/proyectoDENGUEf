'use strict';
const { wrap } = require('./_lib/backend');

module.exports = wrap(async (_req, res) => {
  const url = process.env.APIGW_WS_URL || null;
  res.status(200).json(url ? { url } : { url: null, mode: 'http' });
});
