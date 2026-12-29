import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundlePath, createBundle } from '../scripts/knowledge.mjs';
import { buildIndex } from '../server/retrieval.mjs';
import { indexFromBundle } from '../public/js/kb.js';

const contentDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'content');
const committed = () => JSON.parse(fs.readFileSync(bundlePath, 'utf8'));

test('the committed knowledge bundle is up to date with content/', () => {
  const fresh = createBundle();
  const bundle = committed();
  assert.equal(bundle.version, 1);
  assert.deepEqual(bundle.issues, []);
  assert.equal(bundle.chunks, fresh.chunks);
  assert.deepEqual(bundle.sections, fresh.sections);
  assert.deepEqual(bundle.docs, fresh.docs);
});

test('the browser rebuilds exactly the chunks the server indexes', () => {
  const server = buildIndex(contentDir);
  const browser = indexFromBundle(committed());
  assert.equal(browser.size, server.size);
  assert.deepEqual(
    browser.chunks.map((c) => [c.id, c.section, c.title, c.length]),
    server.chunks.map((c) => [c.id, c.section, c.title, c.length]),
  );
  assert.deepEqual(browser.sections, server.sections);
});
