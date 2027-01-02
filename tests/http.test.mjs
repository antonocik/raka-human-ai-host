import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 13100 + Math.floor(Math.random() * 300);
let child;

before(async () => {
  child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    env: { ...process.env, PORT: String(port), LLM_PROVIDER: 'local' },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 8000;
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {}
    if (Date.now() > deadline) throw new Error('server did not start');
    await new Promise((r) => setTimeout(r, 120));
  }
});

after(() => child?.kill());

test('health reports the knowledge size and provider chain', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.chunks > 20);
  assert.ok(body.providers.includes('local'));
  assert.deepEqual(body.contentIssues, []);
  assert.ok(body.sections.harga > 0);
});

test('chat streams server-sent events', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'berapa biaya agen AI' }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /"type":"meta"/);
  assert.match(text, /"type":"delta"/);
  assert.match(text, /"type":"done"/);
  assert.match(text, /240/);
});

test('empty messages are rejected', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '   ' }),
  });
  assert.equal(res.status, 400);
});

test('static files are served and traversal is blocked', async () => {
  const index = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /Sagara Studio/);

  const script = await fetch(`http://127.0.0.1:${port}/js/character.js`);
  assert.equal(script.status, 200);
  assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8');

  const traversal = await fetch(`http://127.0.0.1:${port}/../server/brain.mjs`);
  assert.notEqual(traversal.status, 200);
});

test('every response carries a request id', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/health`);
  const id = res.headers.get('x-request-id');
  assert.ok(id && id.length >= 8);
});

test('metrics report chat counters and latency after a real turn', async () => {
  await fetch(`http://127.0.0.1:${port}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'berapa biaya agen AI' }),
  }).then((res) => res.text());

  const res = await fetch(`http://127.0.0.1:${port}/api/metrics`);
  const body = await res.json();
  assert.ok(body.counters['http.requests'] > 0);
  assert.ok(body.counters['chat.requests'] >= 1);
  assert.ok(body.latency.count >= 1);
  assert.ok(body.latency.p95 > 0);
  assert.equal(body.chunks > 20, true);
});

test('security headers come with a fresh nonce for the import map', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/`);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /nonce-[A-Za-z0-9+/=]+/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(res.headers.get('permissions-policy'), /microphone=\(self\)/);

  const body = await res.text();
  assert.doesNotMatch(body, /__CSP_NONCE__/);
  const nonce = /nonce="([^"]+)"/.exec(body)?.[1];
  assert.ok(nonce);
  assert.match(csp, new RegExp(`nonce-${nonce.replace(/[+/=]/g, (c) => `\\${c}`)}`));
});

test('the CSP refuses plugins and inline script', async () => {
  const csp = (await fetch(`http://127.0.0.1:${port}/`)).headers.get('content-security-policy');
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /script-src 'self' 'nonce-/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
});

test('each page load gets its own nonce', async () => {
  const [a, b] = await Promise.all([
    fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()),
    fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()),
  ]);
  const na = /nonce="([^"]+)"/.exec(a)?.[1];
  const nb = /nonce="([^"]+)"/.exec(b)?.[1];
  assert.ok(na && nb);
  assert.notEqual(na, nb);
});

test('static assets answer conditional requests with 304', async () => {
  const first = await fetch(`http://127.0.0.1:${port}/css/app.css`);
  assert.equal(first.status, 200);
  const etag = first.headers.get('etag');
  assert.ok(etag);
  await first.text();

  const second = await fetch(`http://127.0.0.1:${port}/css/app.css`, { headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
  assert.equal(await second.text(), '');
});

test('app scripts revalidate instead of being cached forever', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/js/character.js`, { method: 'HEAD' });
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const etag = res.headers.get('etag');
  assert.ok(etag);
  const second = await fetch(`http://127.0.0.1:${port}/js/character.js`, { method: 'HEAD', headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
});

test('vendored three.js stays immutable, the robot ships no model file', async () => {
  const vendor = await fetch(`http://127.0.0.1:${port}/vendor/three/build/three.module.js`, { method: 'HEAD' });
  assert.match(vendor.headers.get('cache-control'), /immutable/);
  const model = await fetch(`http://127.0.0.1:${port}/models/raka.glb`, { method: 'HEAD' });
  assert.equal(model.status, 404);
});

test('the HTML page is never cached with a stale nonce', async () => {
  const first = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const etag = first.headers.get('etag');
  assert.equal(etag, null);
  await first.text();

  const second = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(second.status, 200);
  const body = await second.text();
  assert.match(body, /nonce="[^"]+"/);
});

test('HEAD returns headers without a body', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/og.jpg`, { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.ok(Number(res.headers.get('content-length')) > 1000);
  assert.equal((await res.arrayBuffer()).byteLength, 0);
});

test('compressible text is gzipped when the client asks for it', async () => {
  const { request } = await import('node:http');
  const { raw, headers } = await new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path: '/css/app.css', headers: { 'accept-encoding': 'gzip' } },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ raw: Buffer.concat(chunks), headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(headers['content-encoding'], 'gzip');
  assert.match(headers.vary ?? '', /accept-encoding/);
  assert.equal(raw[0], 0x1f);
  assert.equal(raw[1], 0x8b);
});
