import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSentences, SentenceSplitter } from '../public/js/segmenter.js';

test('plain sentences split on their full stops', () => {
  const { sentences, rest } = splitSentences('Halo. Saya Raka. Ada yang bisa dibantu?');
  assert.deepEqual(sentences, ['Halo.', 'Saya Raka.', 'Ada yang bisa dibantu?']);
  assert.equal(rest, '');
});

test('decimals and currency are not sentence breaks', () => {
  const { sentences } = splitSentences('Mulai dari Rp 1.5 juta. Retainer Rp 60 juta per bulan.');
  assert.deepEqual(sentences, ['Mulai dari Rp 1.5 juta.', 'Retainer Rp 60 juta per bulan.']);
});

test('an email address stays inside the sentence', () => {
  const { sentences } = splitSentences('Surel halo@sagara.studio. Kami balas dalam sehari.');
  assert.deepEqual(sentences, ['Surel halo@sagara.studio.', 'Kami balas dalam sehari.']);
});

test('known abbreviations do not end a sentence', () => {
  const { sentences } = splitSentences('Kantor di Jl. Kemang Raya 12. Buka Senin sampai Jumat.');
  assert.deepEqual(sentences, ['Kantor di Jl. Kemang Raya 12.', 'Buka Senin sampai Jumat.']);
});

test('closing quotes belong to the sentence', () => {
  const { sentences } = splitSentences('"Halo." Dia pergi. Sampai jumpa!');
  assert.deepEqual(sentences, ['"Halo."', 'Dia pergi.', 'Sampai jumpa!']);
});

test('streaming releases only complete sentences', () => {
  const splitter = new SentenceSplitter();
  assert.deepEqual(splitter.push('Harga mulai dari Rp 1'), []);
  assert.deepEqual(splitter.push('.5 juta. Hubungi'), ['Harga mulai dari Rp 1.5 juta.']);
  assert.deepEqual(splitter.push(' kami kapan saja.'), ['Hubungi kami kapan saja.']);
  assert.deepEqual(splitter.flush(), []);
});

test('flush returns text with no closing punctuation', () => {
  const splitter = new SentenceSplitter();
  assert.deepEqual(splitter.push('Halo'), []);
  assert.deepEqual(splitter.flush(), ['Halo']);
});
