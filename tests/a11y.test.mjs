import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prefersReducedMotion, scrollBehavior, announcement } from '../public/js/preferences.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'css', 'app.css'), 'utf8');

test('reduced motion changes scrolling without stopping it', () => {
  assert.equal(scrollBehavior(true), 'auto');
  assert.equal(scrollBehavior(false), 'smooth');
  assert.equal(prefersReducedMotion(() => ({ matches: true })), true);
  assert.equal(prefersReducedMotion(() => ({ matches: false })), false);
  assert.equal(prefersReducedMotion(null), false);
});

test('the live announcement is short and free of directives', () => {
  const line = announcement('[[emote:warm]] Halo, saya Raka. '.repeat(20));
  assert.doesNotMatch(line, /\[\[/);
  assert.ok(line.length <= 240);
  assert.match(line, /…$/);
  assert.equal(announcement('Halo.'), 'Halo.');
});

test('the page has a skip link and a dedicated live region', () => {
  assert.match(html, /class="skip-link" href="#main"/);
  assert.match(html, /id="sr-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="chat-log"[^>]*aria-live="off"/);
  assert.match(html, /aria-controls="chat-log"/);
});

test('styles include focus rings, a screen-reader utility, and reduced motion', () => {
  assert.match(css, /:focus-visible/);
  assert.match(css, /\.sr-only/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});
