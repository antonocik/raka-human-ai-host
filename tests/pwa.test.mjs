import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

test('the manifest is valid and scoped to the deploy directory', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length);
  assert.equal(manifest.icons[0].src, 'favicon.svg');
});

test('every precached file exists, so install never 404s', () => {
  const list = /const PRECACHE = \[([\s\S]*?)\];/.exec(sw)[1];
  const paths = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length > 20);
  for (const entry of paths) {
    const file = entry === './' ? 'index.html' : entry.replace(/^\.\//, '').replace(/\?.*$/, '');
    assert.ok(fs.existsSync(path.join(root, file)), `${entry} tidak ada di public/`);
  }
});

test('the worker leaves API calls and non-GET requests alone', () => {
  assert.match(sw, /request\.method !== 'GET'/);
  assert.match(sw, /includes\('\/api\/'\)/);
  assert.match(sw, /request\.mode === 'navigate'/);
});

test('the page links the manifest and registers the worker only on https', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  const main = fs.readFileSync(path.join(root, 'js', 'main.js'), 'utf8');
  assert.match(main, /location\.protocol === 'https:'/);
  assert.match(main, /serviceWorker\.register/);
});
