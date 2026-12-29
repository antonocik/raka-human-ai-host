import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askUrl, parseAsk } from '../public/js/links.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('ask parameters are decoded and trimmed', () => {
  assert.equal(parseAsk('?ask=berapa%20biayanya'), 'berapa biayanya');
  assert.equal(parseAsk('?tanya=halo+Raka'), 'halo Raka');
  assert.equal(parseAsk('?ask=%20%20'), null);
  assert.equal(parseAsk(''), null);
  assert.equal(parseAsk('?debug=1'), null);
});

test('long questions are capped instead of producing an unusable URL', () => {
  assert.equal(parseAsk(`?ask=${'a'.repeat(400)}`).length, 200);
});

test('share links keep the deploy path and drop old questions', () => {
  const link = askUrl('https://antonocik.github.io/raka-human-ai-host/?ask=lama#kontak', 'berapa biayanya?');
  const url = new URL(link);
  assert.equal(url.pathname, '/raka-human-ai-host/');
  assert.equal(url.searchParams.get('ask'), 'berapa biayanya?');
  assert.equal(url.searchParams.getAll('ask').length, 1);
  assert.equal(url.hash, '');
});

test('the panel has a share button wired to the link helper', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /id="btn-share"/);
  const main = fs.readFileSync(path.join(root, 'js', 'main.js'), 'utf8');
  assert.match(main, /askUrl\(location\.href/);
  assert.match(main, /parseAsk\(location\.search\)/);
});
