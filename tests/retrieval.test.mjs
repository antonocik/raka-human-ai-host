import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex, search, tokenize, relevantSentences } from '../server/retrieval.mjs';

const contentDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'content');
const index = buildIndex(contentDir);

test('index covers every content file', () => {
  assert.ok(index.size > 20, `expected many chunks, got ${index.size}`);
  assert.ok(index.chunks.every((c) => c.text.length > 0));
});

test('tokenizer drops stopwords and normalises suffixes', () => {
  assert.deepEqual(tokenize('Berapa biayanya?'), ['biaya']);
  assert.deepEqual(tokenize('the price of it'), ['price']);
});

test('pricing questions land on the pricing section', () => {
  for (const query of ['berapa biayanya?', 'how much does it cost', 'tarif proyek']) {
    const [top] = search(index, query, 3);
    assert.ok(top, `no result for ${query}`);
    assert.equal(top.section, 'harga', `"${query}" hit ${top.section}: ${top.title}`);
  }
});

test('project questions land on the work section', () => {
  const [top] = search(index, 'tunjukkan karya terbaik', 3);
  assert.equal(top.section, 'karya');
});

test('a named project outranks the section', () => {
  const [top] = search(index, 'ceritakan proyek Segara', 3);
  assert.equal(top.section, 'karya');
  assert.match(top.title, /Segara/);
});

test('contact questions land on the contact section', () => {
  const [top] = search(index, 'nomor telepon kalian', 3);
  assert.equal(top.section, 'kontak');
});

test('relevantSentences keeps the sentences that answer the question', () => {
  const [top] = search(index, 'berapa biaya agen AI', 1);
  const sentences = relevantSentences(top, 'berapa biaya agen AI', 2);
  assert.ok(sentences.length >= 1);
  assert.match(sentences.join(' '), /240|juta/i);
});

test('inflected question words still find their document', () => {
  const [contact] = search(index, 'cara menghubungi', 3);
  assert.ok(contact, 'no result for "cara menghubungi"');
  assert.equal(contact.section, 'kontak');

  const [team] = search(index, 'siapa saja timnya', 3);
  assert.ok(team, 'no result for "siapa saja timnya"');
  assert.equal(team.section, 'tim');
});

test('nonsense queries do not fabricate a match', () => {
  const results = search(index, 'zzzz qqqq', 3);
  assert.equal(results.length, 0);
});

test('adjacent query words outrank scattered matches', () => {
  const [top] = search(index, 'harga proyek agen AI', 3);
  assert.ok(top.confidence > 0 && top.confidence < 1);
  assert.equal(top.section, 'harga');
  assert.ok(top.phrase > 0, 'expected an adjacent bigram match');
});

test('confidence rises with a better match', () => {
  const [strong] = search(index, 'berapa biaya agen AI', 1);
  const [weak] = search(index, 'agen', 1);
  assert.ok(strong.confidence > weak.confidence);
});

test('every content file passes the front-matter checks', () => {
  assert.deepEqual(index.issues, []);
  assert.ok(Object.keys(index.sections).length >= 8);
});

test('the expanded knowledge base answers technology and privacy questions', () => {
  const [tech] = search(index, 'teknologi apa yang dipakai', 3);
  assert.equal(tech.section, 'hero');
  assert.match(tech.text, /three\.js/i);

  const [privacy] = search(index, 'apakah data obrolan saya disimpan', 3);
  assert.equal(privacy.section, 'faq');
  assert.match(privacy.text, /localStorage|tidak disimpan/i);
});
