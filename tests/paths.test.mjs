import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const rootAbsolute = /(?:href|src)="\/(?!\/)/g;

test('the page loads every asset with a relative URL so a subpath deploy works', () => {
  assert.deepEqual(html.match(rootAbsolute) ?? [], []);
  assert.match(html, /href="css\/app\.css"/);
  assert.match(html, /src="js\/main\.js"/);
  assert.match(html, /href="favicon\.svg"/);
});

test('the import map points at relative vendor paths', () => {
  const map = JSON.parse(/<script type="importmap"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.match(map.imports.three, /^\.\//);
  assert.match(map.imports['three/addons/'], /^\.\//);
  assert.match(html, /nonce="__CSP_NONCE__"|nonce="[^"]+"/);
});

test('JavaScript never fetches a root absolute path', () => {
  const dir = path.join(root, 'js');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.doesNotMatch(source, /fetch\(['"`]\/[a-z]/, `${file} memakai path absolut`);
    assert.doesNotMatch(source, /['"]\/(css|js|models|vendor|data)\//, `${file} memakai path absolut`);
  }
});

test('the stylesheet does not reference root absolute files', () => {
  const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
  assert.doesNotMatch(css, /url\((['"]?)\/(css|js|models|vendor|data)\//);
});

test('module-relative URLs stay inside the deploy directory', () => {
  const base = 'https://antonocik.github.io/raka-human-ai-host/';
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.js') ? [full] : [];
  });
  for (const file of walk(path.join(root, 'js'))) {
    const source = fs.readFileSync(file, 'utf8');
    // Two levels up from /<repo>/js/ leaves the repo and breaks on Pages.
    for (const match of source.matchAll(/new URL\('([^']+)',\s*import\.meta\.url\)/g)) {
      const resolved = new URL(match[1], base + path.relative(root, file));
      assert.ok(resolved.href.startsWith(base), `${path.relative(root, file)}: ${match[1]} -> ${resolved.href}`);
    }
  }
});
