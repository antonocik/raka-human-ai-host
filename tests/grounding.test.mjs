import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, search } from '../server/retrieval.mjs';
import { createBrain, verifyGrounding } from '../server/brain.mjs';

const contentDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'content');
const index = buildIndex(contentDir);

const reply = { text: '' };
const stub = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ message: { content: reply.text } })}\n`);
    res.write(`${JSON.stringify({ done: true })}\n`);
    res.end();
  });
});

let brain;

before(async () => {
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const { port } = stub.address();
  process.env.OLLAMA_URL = `http://127.0.0.1:${port}`;
  brain = createBrain({ index });
});

after(() => {
  stub.close();
  delete process.env.OLLAMA_URL;
});

async function collect(question) {
  const events = [];
  for await (const event of brain.stream({ query: question, visitor: { name: '', visits: 1, topics: [] } })) {
    events.push(event);
  }
  return events;
}

test('a figure outside the retrieved context is flagged', () => {
  const chunks = search(index, 'berapa biaya agen AI', 4);
  assert.equal(verifyGrounding('Agen AI mulai dari Rp 240 juta.', chunks).ok, true);
  const bad = verifyGrounding('Agen AI mulai dari Rp 500 juta.', chunks);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.unsupported, ['500']);
});

test('the deterministic brain never quotes a figure outside the knowledge base', async () => {
  for (const question of ['berapa biaya agen AI', 'berapa biaya sprint temuan', 'tunjukkan karya terbaik', 'siapa Antono', 'cara menghubungi']) {
    const events = await collect(question);
    const text = events.filter((e) => e.type === 'delta' || e.type === 'replace').map((e) => e.value).join('');
    assert.equal(verifyGrounding(text, search(index, question, 4)).ok, true, `${question} invented a figure: ${text}`);
  }
});

test('an invented price from the model is replaced by the grounded answer', async () => {
  reply.text = '[[emote:warm]] [[gesture:explain]] Agen AI kami mulai dari Rp 500 juta.';
  const events = await collect('berapa biaya agen AI');
  const replacement = events.filter((e) => e.type === 'replace').map((e) => e.value).join('');
  assert.ok(replacement, 'expected a replacement event');
  assert.match(replacement, /240/);
  assert.doesNotMatch(replacement, /500/);
  assert.ok(events.some((e) => e.type === 'grounding' && e.ok === false));
  assert.equal(events.at(-1).type, 'done');
});

test('a grounded model answer streams untouched', async () => {
  reply.text = '[[emote:warm]] [[gesture:explain]] Agen AI mulai dari Rp 240 juta.';
  const events = await collect('berapa biaya agen AI');
  const text = events.filter((e) => e.type === 'delta').map((e) => e.value).join('');
  assert.match(text, /240/);
  assert.equal(events.some((e) => e.type === 'replace'), false);
});

test('a fabrication in the second sentence still triggers a replacement', async () => {
  reply.text = 'Saya Raka. Harganya Rp 999 juta.';
  const events = await collect('berapa biaya agen AI');
  assert.ok(events.some((e) => e.type === 'delta'), 'first sentence should stream');
  const replacement = events.find((e) => e.type === 'replace');
  assert.ok(replacement);
  assert.doesNotMatch(replacement.value, /999/);
});
