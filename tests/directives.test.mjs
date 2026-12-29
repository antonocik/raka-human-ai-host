import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DirectiveParser } from '../public/js/directives.js';

test('directives are extracted and never shown as text', () => {
  const parser = new DirectiveParser();
  const { text, directives } = parser.push('[[emote:warm]] [[gesture:wave]] Halo semuanya');
  assert.equal(text.trim(), 'Halo semuanya');
  assert.deepEqual(directives, [
    { kind: 'emote', value: 'warm' },
    { kind: 'gesture', value: 'wave' },
  ]);
});

test('a tag split across chunks does not leak into the text', () => {
  const parser = new DirectiveParser();
  const a = parser.push('Halo [[emo');
  const b = parser.push('te:warm]] dunia');
  assert.equal(a.text, 'Halo ');
  assert.equal(b.text, ' dunia');
  assert.deepEqual(b.directives, [{ kind: 'emote', value: 'warm' }]);
});

test('a trailing bracket is held back until we know what it is', () => {
  const parser = new DirectiveParser();
  const first = parser.push('Nilai 5 [[act');
  assert.equal(first.text, 'Nilai 5 ');
  const second = parser.push('ion:card:segara]] ya');
  assert.deepEqual(second.directives, [{ kind: 'action', value: 'card:segara' }]);
  assert.equal(second.text, ' ya');
});

test('flush drops an unterminated tag', () => {
  const parser = new DirectiveParser();
  parser.push('Halo [[emote:wa');
  const tail = parser.flush();
  assert.equal(tail.text, '');
  assert.deepEqual(tail.directives, []);
});

test('action values keep their arguments', () => {
  const parser = new DirectiveParser();
  const { directives } = parser.push('[[action:open:mailto:halo@sagara.studio]]');
  assert.deepEqual(directives, [{ kind: 'action', value: 'open:mailto:halo@sagara.studio' }]);
});
