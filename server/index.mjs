import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline, Readable } from 'node:stream';
import { buildIndex } from './retrieval.mjs';
import { createBrain } from './brain.mjs';
import { Metrics } from './metrics.mjs';
import { normalizeBase, stripBase } from './base-path.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = process.env.PUBLIC_DIR ? path.resolve(root, process.env.PUBLIC_DIR) : path.join(root, 'public');
const basePath = normalizeBase(process.env.BASE_PATH);
const PORT = Number(process.env.PORT ?? 12000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
};

const index = buildIndex(path.join(root, 'content'));
if (index.issues.length) {
  console.warn(`[content] ${index.issues.length} masalah:`);
  for (const issue of index.issues) console.warn(`  - ${issue}`);
}
const brain = createBrain({
  index,
  log: (line) => console.log(line),
});
const metrics = new Metrics();
const buckets = new Map();

function rateLimit(ip) {
  const now = Date.now();
  const bucket = buckets.get(ip) ?? { minute: [], day: [] };
  bucket.minute = bucket.minute.filter((t) => now - t < 60_000);
  bucket.day = bucket.day.filter((t) => now - t < 86_400_000);
  if (bucket.minute.length >= 20 || bucket.day.length >= 300) {
    buckets.set(ip, bucket);
    return false;
  }
  bucket.minute.push(now);
  bucket.day.push(now);
  buckets.set(ip, bucket);
  return true;
}

const SECURITY_HEADERS = (nonce) => ({
  'content-security-policy': [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // GLTFLoader reads embedded textures through fetch(blob:), so connect-src must allow it.
    "connect-src 'self' blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
});

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleChat(req, res) {
  const ip = req.socket.remoteAddress ?? 'unknown';
  if (!rateLimit(ip)) {
    metrics.inc('chat.rate_limited');
    sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi sebentar.' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    sendJson(res, 400, { error: 'Body tidak valid.' });
    return;
  }

  const message = String(payload.message ?? '').slice(0, 1000).trim();
  if (!message) {
    sendJson(res, 400, { error: 'Pesan kosong.' });
    return;
  }

  const history = Array.isArray(payload.history)
    ? payload.history
        .filter((m) => m && typeof m.content === 'string')
        .slice(-8)
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content).slice(0, 1200) }))
    : [];
  const visitor = {
    name: typeof payload.visitor?.name === 'string' ? payload.visitor.name.slice(0, 40) : '',
    visits: Number(payload.visitor?.visits ?? 1),
    topics: Array.isArray(payload.visitor?.topics) ? payload.visitor.topics.slice(0, 6).map((t) => String(t).slice(0, 60)) : [],
  };

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(': open\n\n');

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  const started = Date.now();
  let provider = 'local';
  let events = 0;
  metrics.inc('chat.requests');
  try {
    for await (const event of brain.stream({ query: message, history, visitor, signal: controller.signal })) {
      if (res.writableEnded) break;
      events += 1;
      if (event.type === 'meta' && event.provider === 'guard') {
        provider = 'guard';
        metrics.inc('chat.guard');
      }
      if (event.type === 'grounding' && event.ok === false) metrics.inc('chat.regrounded');
      if (event.type === 'delta' && event.provider) provider = event.provider;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    const ms = Date.now() - started;
    metrics.observe(ms);
    metrics.inc(`chat.provider.${provider}`);
    console.log(`[chat] ${res.getHeader('x-request-id') ?? '-'} ${ms}ms provider=${provider} events=${events}`);
    res.write(`data: ${JSON.stringify({ type: 'stats', ms })}\n\n`);
  } catch (error) {
    metrics.inc('chat.errors');
    console.error('[chat]', error);
    res.write(`data: ${JSON.stringify({ type: 'error', message: 'Server gagal menjawab.' })}\n\n`);
  }
  res.end();
}

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.md', '.txt']);

function etagFor(stat) {
  return `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

function pickEncoding(req, ext, size) {
  if (size < 1024 || !COMPRESSIBLE.has(ext)) return null;
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

function compressStream(encoding) {
  if (encoding === 'br') return zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
  return zlib.createGzip({ level: 6 });
}

function serveStatic(req, res, urlPath, nonce) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const target = clean === '/' ? '/index.html' : clean;
  const filePath = path.join(publicDir, path.normalize(target).replace(/^([/\\])+/, ''));
  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    // Models change without a new URL, so they must revalidate; vendor/ is pinned and safe to keep.
    const immutable = target.startsWith('/vendor/');
    // The HTML carries a per-request nonce, so it must never be reused from a 304.
    const etag = ext === '.html' ? null : etagFor(stat);
    const cacheControl = ext === '.html' ? 'no-store' : immutable ? 'public, max-age=31536000, immutable' : 'no-cache';
    const conditional = String(req.headers['if-none-match'] ?? '')
      .split(',')
      .map((value) => value.trim());
    if (etag && conditional.includes(etag)) {
      res.writeHead(304, { etag, 'cache-control': cacheControl, vary: 'accept-encoding' });
      res.end();
      return;
    }
    const encoding = pickEncoding(req, ext, stat.size);
    const headers = {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': cacheControl,
      vary: 'accept-encoding',
    };
    if (etag) headers.etag = etag;
    if (encoding) headers['content-encoding'] = encoding;

    if (ext === '.html') {
      // The import map is an inline script, so the page needs a fresh nonce each time.
      fs.readFile(filePath, (readErr, buffer) => {
        if (readErr) {
          sendJson(res, 404, { error: 'Not found' });
          return;
        }
        const body = Buffer.from(buffer.toString('utf8').replaceAll('__CSP_NONCE__', nonce));
        sendBody(req, res, headers, body, encoding);
      });
      return;
    }

    if (!encoding) headers['content-length'] = stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const file = fs.createReadStream(filePath);
    if (encoding) pipeline(file, compressStream(encoding), res, () => {});
    else file.pipe(res);
  });
}

function sendBody(req, res, headers, body, encoding) {
  if (!encoding) {
    res.writeHead(200, { ...headers, 'content-length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  pipeline(Readable.from(body), compressStream(encoding), res, () => {});
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const requestId = crypto.randomUUID();
  const nonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('x-request-id', requestId);
  for (const [name, value] of Object.entries(SECURITY_HEADERS(nonce))) res.setHeader(name, value);
  metrics.inc('http.requests');

  if (basePath !== '/' && url.pathname === '/') {
    res.writeHead(302, { location: `${basePath}/` });
    res.end();
    return;
  }
  const routed = stripBase(url.pathname, basePath);
  if (routed === null) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  url.pathname = routed;

  if (req.method === 'POST' && url.pathname === '/api/chat') return handleChat(req, res);

  if (req.method === 'GET' && url.pathname === '/api/metrics') {
    return sendJson(res, 200, { ...metrics.snapshot(), chunks: index.size, providers: brain.providers });
  }

  if (url.pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      chunks: index.size,
      sections: index.sections,
      contentIssues: index.issues,
      providers: brain.providers,
      uptime: Math.round(process.uptime()),
    });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  return serveStatic(req, res, url.pathname, nonce);
});

server.listen(PORT, () => {
  console.log(`Raka listening on http://localhost:${PORT}  (providers: ${brain.providers.join(' → ')})`);
  console.log(`Knowledge: ${index.size} chunks`);
});
