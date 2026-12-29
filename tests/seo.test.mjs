import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const SITE = 'https://antonocik.github.io/raka-human-ai-host/';

test('the canonical URL is the Pages address and matches og:url', () => {
  assert.match(html, new RegExp(`rel="canonical" href="${SITE}"`));
  assert.match(html, new RegExp(`property="og:url" content="${SITE}"`));
});

test('social cards have an image that actually ships', () => {
  assert.match(html, new RegExp(`property="og:image" content="${SITE}og\\.jpg"`));
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  const image = path.join(root, 'og.jpg');
  assert.ok(fs.statSync(image).size > 10_000);
});

test('structured data parses and names the studio', () => {
  const json = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)[1];
  const data = JSON.parse(json);
  const org = data['@graph'].find((node) => node['@type'] === 'Organization');
  assert.equal(org.name, 'Sagara Studio');
  assert.equal(org.url, SITE);
  assert.equal(org.email, 'halo@sagara.studio');
  assert.ok(data['@graph'].some((node) => node['@type'] === 'WebSite'));
});

test('robots and sitemap point at the live address', () => {
  const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/antonocik\.github\.io\/raka-human-ai-host\/sitemap\.xml/);
  const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, new RegExp(`<loc>${SITE}</loc>`));
});
