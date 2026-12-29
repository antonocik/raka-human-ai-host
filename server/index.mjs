import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { buildIndex } from './retrieval.mjs';
import { createBrain } from './brain.mjs';
import { Metrics } from './metrics.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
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

function serveStatic(req, res, urlPath) {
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
    const immutable = target.startsWith('/vendor/') || target.startsWith('/models/');
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const requestId = crypto.randomUUID();
  res.setHeader('x-request-id', requestId);
  metrics.inc('http.requests');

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

  return serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`Raka listening on http://localhost:${PORT}  (providers: ${brain.providers.join(' → ')})`);
  console.log(`Knowledge: ${index.size} chunks`);
});
