'use strict';

/**
 * NabzNet — zero-dependency local server core.
 * Serves the PWA, persists app state and samples real Windows network traffic.
 * Used by both the standalone Node server and the Electron desktop app.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8'
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const SAMPLE_INTERVAL_MS = 1500;

function getLanAddresses() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        result.push({ name, address: net.address });
      }
    }
  }
  return result;
}

function parseNetstatBytes(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 3) continue;
    if (!/^\d[\d.,]*$/.test(parts[1]) || !/^\d[\d.,]*$/.test(parts[2])) continue;
    if (/^\d+$/.test(parts[0])) continue;
    const rx = Number(parts[1].replace(/[^\d]/g, ''));
    const tx = Number(parts[2].replace(/[^\d]/g, ''));
    if (Number.isFinite(rx) && Number.isFinite(tx)) return { rx, tx };
  }
  return null;
}

function readLinuxBytes() {
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    let rx = 0;
    let tx = 0;
    for (const line of raw.split('\n').slice(2)) {
      const [iface, data] = line.split(':');
      if (!iface || !data || iface.trim() === 'lo') continue;
      const cols = data.trim().split(/\s+/);
      rx += Number(cols[0]) || 0;
      tx += Number(cols[8]) || 0;
    }
    return { rx, tx };
  } catch {
    return null;
  }
}

function readWindowsBytes() {
  return new Promise((resolve) => {
    execFile('netstat', ['-e'], { timeout: 2800, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      resolve(parseNetstatBytes(stdout));
    });
  });
}

function createStatsSampler(version) {
  const initial = {
    connected: false,
    platform: process.platform,
    hostname: os.hostname(),
    adapter: 'در حال اتصال به کارت شبکه…',
    rxBytes: 0,
    txBytes: 0,
    rxSpeed: 0,
    txSpeed: 0,
    sessionBytes: 0,
    timestamp: Date.now(),
    version
  };

  let latest = { ...initial };
  let previous = null;
  let sessionBytes = 0;
  let timer = null;
  let inFlight = false;

  async function readTotals() {
    if (process.platform === 'win32') return readWindowsBytes();
    if (process.platform === 'linux') return readLinuxBytes();
    return null;
  }

  async function poll() {
    if (inFlight) return;
    inFlight = true;
    try {
      const sample = await readTotals();
      const now = Date.now();
      if (!sample) {
        latest = {
          ...latest,
          connected: false,
          adapter: process.platform === 'win32' ? 'کارت شبکه در دسترس نیست' : 'پایش زنده فقط در ویندوز فعال است',
          rxSpeed: 0,
          txSpeed: 0,
          timestamp: now
        };
        return;
      }

      let rxSpeed = 0;
      let txSpeed = 0;
      if (previous) {
        const dt = Math.max(0.2, (now - previous.time) / 1000);
        const dRx = sample.rx >= previous.rx ? sample.rx - previous.rx : 0;
        const dTx = sample.tx >= previous.tx ? sample.tx - previous.tx : 0;
        rxSpeed = Math.round(dRx / dt);
        txSpeed = Math.round(dTx / dt);
        sessionBytes += dRx + dTx;
      }

      previous = { rx: sample.rx, tx: sample.tx, time: now };
      latest = {
        connected: true,
        platform: process.platform,
        hostname: os.hostname(),
        adapter: 'کارت شبکه ویندوز (زنده)',
        rxBytes: sample.rx,
        txBytes: sample.tx,
        rxSpeed,
        txSpeed,
        sessionBytes,
        timestamp: now,
        version
      };
    } finally {
      inFlight = false;
    }
  }

  return {
    start() {
      if (timer) return;
      poll();
      timer = setInterval(poll, SAMPLE_INTERVAL_MS);
      if (timer.unref) timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    getLatest() {
      return latest;
    }
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('payload_too_large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('invalid_json'), { status: 400 }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function isValidState(data) {
  return Boolean(
    data &&
      typeof data === 'object' &&
      Array.isArray(data.packages) &&
      Array.isArray(data.apps) &&
      Array.isArray(data.logs)
  );
}

function startNabzServer(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, '..', 'web'));
  const dataDir = path.resolve(options.dataDir || rootDir);
  const dataFile = path.join(dataDir, 'data_store.json');
  const host = options.host || '0.0.0.0';
  const startPort = Number.isFinite(Number(options.port)) ? Number(options.port) : 8765;
  const maxPortTries = Number.isFinite(Number(options.maxPortTries)) ? Number(options.maxPortTries) : 20;
  const version = options.version || '2.0.3';
  const sampler = options.stats === false ? null : createStatsSampler(version);

  let actualPort = startPort;
  let closing = false;

  function getStats() {
    return {
      ...(sampler ? sampler.getLatest() : {
        connected: false,
        platform: process.platform,
        hostname: os.hostname(),
        adapter: 'پایش زنده غیرفعال است',
        rxBytes: 0,
        txBytes: 0,
        rxSpeed: 0,
        txSpeed: 0,
        sessionBytes: 0,
        timestamp: Date.now(),
        version
      }),
      lanUrls: buildLanUrls(actualPort),
      port: actualPort,
      version
    };
  }

  if (!fs.existsSync(rootDir)) {
    return Promise.reject(new Error(`Web root not found: ${rootDir}`));
  }
  fs.mkdirSync(dataDir, { recursive: true });

  function buildLanUrls(port) {
    if (host !== '0.0.0.0' && host !== '::') return [];
    return getLanAddresses().map((item) => `http://${item.address}:${port}`);
  }

  function serveStatic(req, res, pathname) {
    let relative = pathname === '/' ? '/index.html' : pathname;
    try {
      relative = decodeURIComponent(relative);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    const filePath = path.resolve(rootDir, '.' + relative);
    const rootPrefix = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
    if (filePath !== rootDir && !filePath.startsWith(rootPrefix)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        // SPA-style fallback for extension-less paths only.
        if (path.extname(relative) === '' && pathname !== '/') {
          return sendFile(path.join(rootDir, 'index.html'), 'index.html');
        }
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      sendFile(filePath, path.basename(filePath));
    });

    function sendFile(target, base) {
      const ext = path.extname(target).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const cacheable = !['.html', '.webmanifest'].includes(ext) && base !== 'sw.js';
      fs.readFile(target, (err, content) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': content.length,
          'Cache-Control': cacheable ? 'public, max-age=3600' : 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        });
        if (req.method === 'HEAD') res.end();
        else res.end(content);
      });
    }
  }

  const server = http.createServer(async (req, res) => {
    let urlObj;
    try {
      urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendJson(res, 400, { error: 'bad_request' });
      return;
    }
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400'
      });
      res.end();
      return;
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        app: 'nabznet',
        version,
        port: actualPort,
        hostname: os.hostname(),
        platform: process.platform
      });
      return;
    }

    if (pathname === '/api/stats' && req.method === 'GET') {
      sendJson(res, 200, getStats());
      return;
    }

    if (pathname === '/api/data' && req.method === 'GET') {
      if (!fs.existsSync(dataFile)) {
        sendJson(res, 200, { exists: false, data: null });
        return;
      }
      try {
        const raw = fs.readFileSync(dataFile, 'utf8');
        const parsed = JSON.parse(raw);
        // Demo data from older builds was flagged with isSample; never serve it as user data.
        if (parsed && typeof parsed === 'object' && parsed.isSample === true) {
          sendJson(res, 200, { exists: false, data: null });
          return;
        }
        sendJson(res, 200, { exists: true, data: parsed, savedAt: fs.statSync(dataFile).mtimeMs });
      } catch {
        sendJson(res, 500, { error: 'read_failed' });
      }
      return;
    }

    if (pathname === '/api/data' && req.method === 'POST') {
      try {
        const parsed = await readJsonBody(req);
        if (!isValidState(parsed)) {
          sendJson(res, 400, { ok: false, error: 'invalid_state' });
          return;
        }
        const tmpFile = `${dataFile}.${process.pid}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(parsed, null, 2), 'utf8');
        fs.renameSync(tmpFile, dataFile);
        sendJson(res, 200, { ok: true, savedAt: new Date().toISOString() });
      } catch (err) {
        sendJson(res, err.status || 500, { ok: false, error: err.message || 'write_failed' });
      }
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }

    serveStatic(req, res, pathname);
  });

  return new Promise((resolve, reject) => {
    let attempt = 0;

    function tryListen(port) {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        if (err && err.code === 'EADDRINUSE' && attempt < maxPortTries) {
          attempt += 1;
          tryListen(startPort + attempt);
          return;
        }
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        actualPort = server.address().port;
        if (sampler) sampler.start();
        resolve({
          server,
          port: actualPort,
          host,
          url: `http://localhost:${actualPort}`,
          lanUrls: buildLanUrls(actualPort),
          dataFile,
          getStats,
          close() {
            if (closing) return Promise.resolve();
            closing = true;
            if (sampler) sampler.stop();
            return new Promise((done) => server.close(() => done()));
          }
        });
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    }

    tryListen(startPort);
  });
}

module.exports = {
  startNabzServer,
  getLanAddresses,
  parseNetstatBytes,
  isValidState
};
