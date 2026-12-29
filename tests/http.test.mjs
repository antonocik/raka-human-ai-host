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

  const model = await fetch(`http://127.0.0.1:${port}/models/raka.glb`);
  assert.equal(model.status, 200);
  assert.equal(model.headers.get('content-type'), 'model/gltf-binary');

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
