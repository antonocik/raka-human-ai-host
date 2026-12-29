import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

test('npm run build produces a static site ready for a subpath deploy', () => {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'pipe' });

  for (const file of [
    'index.html',
    'js/main.js',
    'js/core/retrieval-core.mjs',
    'css/app.css',
    'data/knowledge.json',
    'models/raka.glb',
    'vendor/three/build/three.module.js',
    'build-info.json',
  ]) {
    assert.ok(fs.existsSync(path.join(dist, file)), `dist/${file} hilang`);
  }

  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.deepEqual(html.match(/(?:href|src)="\/(?!\/)/g) ?? [], []);

  const bundle = JSON.parse(fs.readFileSync(path.join(dist, 'data/knowledge.json'), 'utf8'));
  assert.equal(bundle.chunks, 44);
  assert.deepEqual(bundle.issues, []);

  const worker = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  assert.doesNotMatch(worker, /__BUILD__/);
  assert.match(worker, /const VERSION = '[0-9a-f]+';/);

  const info = JSON.parse(fs.readFileSync(path.join(dist, 'build-info.json'), 'utf8'));
  assert.equal(info.chunks, 44);
  assert.ok(info.builtAt);
});
