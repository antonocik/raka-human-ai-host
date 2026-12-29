import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBase, stripBase } from '../server/base-path.mjs';

test('base paths are normalized to a single leading slash', () => {
  assert.equal(normalizeBase(undefined), '/');
  assert.equal(normalizeBase(''), '/');
  assert.equal(normalizeBase('/'), '/');
  assert.equal(normalizeBase('raka-human-ai-host'), '/raka-human-ai-host');
  assert.equal(normalizeBase('/raka-human-ai-host/'), '/raka-human-ai-host');
});

test('the preview server strips the Pages prefix before routing', () => {
  const base = '/raka-human-ai-host';
  assert.equal(stripBase('/raka-human-ai-host', base), '/');
  assert.equal(stripBase('/raka-human-ai-host/', base), '/');
  assert.equal(stripBase('/raka-human-ai-host/js/main.js', base), '/js/main.js');
  assert.equal(stripBase('/raka-human-ai-host/api/health', base), '/api/health');
  assert.equal(stripBase('/raka-human-ai-hostx/', base), null);
  assert.equal(stripBase('/', base), null);
});

test('without a base every path passes through unchanged', () => {
  assert.equal(stripBase('/js/main.js', '/'), '/js/main.js');
});
