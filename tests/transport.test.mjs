import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTransports,
  decideTransport,
  readSse,
  streamWithFallback,
} from '../public/js/transport.js';


test('transport choice follows the mode and the probe', () => {
  assert.equal(decideTransport('auto', true), 'server');
  assert.equal(decideTransport('auto', false), 'browser');
  assert.equal(decideTransport('local', true), 'browser');
  assert.equal(decideTransport('server', false), 'server');
});

test('SSE frames survive being split across chunks', async () => {
  async function* chunks() {
    yield 'data: {"type":"meta","sour';
    yield 'ces":[{"section":"harga"}]}\n\ndata: {"type":"delta","value":"240"}\n';
    yield '\n: keep-alive\n\ndata: {"type":"done"}\n\n';
  }
  const events = [];
  for await (const event of readSse(chunks())) events.push(event);
  assert.deepEqual(events.map((e) => e.type), ['meta', 'delta', 'done']);
  assert.equal(events[0].sources[0].section, 'harga');
});

test('a broken frame is skipped instead of killing the stream', async () => {
  async function* chunks() {
    yield 'data: {not json}\n\ndata: {"type":"done"}\n\n';
  }
  const events = [];
  for await (const event of readSse(chunks())) events.push(event);
  assert.deepEqual(events, [{ type: 'done' }]);
});

const failing = { name: 'server', async *stream() { throw new Error('offline'); } };
const local = { name: 'browser', async *stream() { yield { type: 'delta', value: 'lokal' }; yield { type: 'done' }; } };

test('a server that fails before the first token falls back to the browser brain', async () => {
  const events = [];
  for await (const event of streamWithFallback(failing, local, {})) events.push(event);
  assert.equal(events[0].type, 'meta');
  assert.equal(events[0].fallback, 'server');
  assert.deepEqual(events.slice(1), [{ type: 'delta', value: 'lokal' }, { type: 'done' }]);
});

test('a server that fails mid-answer does not silently switch brains', async () => {
  const halfBroken = {
    name: 'server',
    async *stream() {
      yield { type: 'delta', value: 'setengah' };
      throw new Error('offline');
    },
  };
  await assert.rejects(async () => {
    for await (const _ of streamWithFallback(halfBroken, local, {})) { /* drain */ }
  }, /offline/);
});

test('auto mode probes once and reuses the decision', async () => {
  let probes = 0;
  const transports = createTransports({
    mode: 'auto',
    local,
    probe: async () => { probes += 1; return false; },
  });
  const events = [];
  for await (const event of transports.stream({ query: 'halo' })) events.push(event);
  for await (const event of transports.stream({ query: 'halo' })) events.push(event);
  assert.equal(probes, 1);
  assert.equal((await transports.resolve()).name, 'browser');
  assert.equal(events.filter((e) => e.type === 'done').length, 2);
});
