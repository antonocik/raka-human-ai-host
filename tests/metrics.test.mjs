import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Metrics } from '../server/metrics.mjs';

test('counters add up and can be incremented by more than one', () => {
  const metrics = new Metrics();
  metrics.inc('chat.requests');
  metrics.inc('chat.requests');
  metrics.inc('chat.guard', 3);
  const { counters } = metrics.snapshot();
  assert.equal(counters['chat.requests'], 2);
  assert.equal(counters['chat.guard'], 3);
});

test('latency percentiles are nearest-rank and ignore bad samples', () => {
  const metrics = new Metrics();
  for (const ms of [10, 20, 30, 40, 100]) metrics.observe(ms);
  metrics.observe(Number.NaN);
  const { latency } = metrics.snapshot();
  assert.equal(latency.count, 5);
  assert.equal(latency.p50, 30);
  assert.equal(latency.p95, 100);
  assert.equal(latency.max, 100);
});

test('an empty window reports zero instead of throwing', () => {
  const { latency } = new Metrics().snapshot();
  assert.deepEqual(latency, { count: 0, p50: 0, p95: 0, max: 0 });
});
