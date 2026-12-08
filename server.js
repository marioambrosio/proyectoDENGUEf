'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const WEB_DIR = path.resolve(__dirname, 'web-radar');
const API_DIR = path.resolve(__dirname, 'api');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function enhanceRes(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data)) {
      return res.json(data);
    }
    res.end(data);
    return res;
  };
  return res;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return resolve(undefined);
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
    req.on('error', reject);
  });
}

function resolveSafe(baseDir, relPath) {
  const target = path.resolve(baseDir, '.' + path.posix.normalize('/' + relPath));
  if (target !== baseDir && !target.startsWith(baseDir + path.sep)) {
    return null;
  }
  return target;
}

const server = http.createServer(async (req, res) => {
  enhanceRes(res);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname.startsWith('/api/')) {
    const name = pathname.slice('/api/'.length).replace(/\/+$/, '');
    if (!name || name.startsWith('_') || name.includes('/')) {
      return res.status(404).json({ error: 'Endpoint no encontrado' });
    }
    const handlerPath = resolveSafe(API_DIR, `${name}.js`);
    if (!handlerPath || !fs.existsSync(handlerPath)) {
      return res.status(404).json({ error: 'Endpoint no encontrado' });
    }
    req.query = Object.fromEntries(url.searchParams.entries());
    req.body = await readJsonBody(req);
    const handler = require(handlerPath);
    return handler(req, res);
  }

  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const filePath = resolveSafe(WEB_DIR, rel);
  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return res.status(404).send('Not found');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  if (pathname === '/config.js') {
    res.setHeader('Cache-Control', 'no-store');
  }
  fs.createReadStream(filePath).pipe(res);
});

const MAX_PORT_TRIES = 10;

function listen(port, attempt = 0) {
  const onError = (err) => {
    if (err.code === 'EADDRINUSE' && !process.env.PORT && attempt < MAX_PORT_TRIES) {
      const next = port + 1;
      console.warn(`El puerto ${port} está ocupado, intentando en ${next}...`);
      return listen(next, attempt + 1);
    }
    if (err.code === 'EADDRINUSE') {
      console.error(`Error: el puerto ${port} ya está en uso. Cierra el proceso anterior o usa PORT=<otro_puerto> npm start.`);
      process.exit(1);
    }
    throw err;
  };

  server.once('error', onError);
  server.listen(port, HOST, () => {
    server.removeListener('error', onError);
    const modo = process.env.SQL_SERVER ? 'SQL Server' : 'Simulación local (sin BD)';
    console.log(`Radar del Dengue corriendo en http://localhost:${port} [${modo}]`);
  });
}

listen(PORT);
