import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, LipSync } from '../public/js/lipsync.js';

test('timeline covers the whole utterance', () => {
  const { segments, duration } = buildTimeline('Halo, saya Raka. Mau tanya apa?');
  assert.ok(duration > 1, `too short: ${duration}`);
  assert.ok(segments.length > 10);
  assert.ok(segments.every((s) => s.open >= 0 && s.open <= 1));
  let cursor = 0;
  for (const segment of segments) {
    assert.ok(segment.t >= cursor - 1e-9, 'segments must be ordered');
    cursor = segment.t + segment.dur;
  }
});

test('plosives close the mouth, open vowels open it', () => {
  const closed = buildTimeline('mmm ppp bbb');
  const open = buildTimeline('aaaa oooo');
  const peak = (timeline) => Math.max(...timeline.segments.map((s) => s.open));
  assert.ok(peak(open) > 0.75);
  assert.ok(peak(closed) < peak(open) / 3);
});

test('punctuation creates pauses', () => {
  const withStop = buildTimeline('Ya. Tidak.');
  const without = buildTimeline('Ya Tidak');
  assert.ok(withStop.duration > without.duration);
});

test('char times are monotonic, so boundary events can re-anchor', () => {
  const text = 'Kami membangun produk dan agen AI.';
  const { charTimes } = buildTimeline(text);
  assert.equal(charTimes.length, text.length + 1);
  for (let i = 1; i < charTimes.length; i += 1) {
    assert.ok(charTimes[i] >= charTimes[i - 1]);
  }
});

test('the player returns a bounded mouth opening and stops on its own', async () => {
  let clock = 0;
  const lipsync = new LipSync({ now: () => clock });
  lipsync.start('Halo semuanya, apa kabar hari ini?');
  let max = 0;
  for (let i = 0; i < 60; i += 1) {
    clock += 16;
    const open = lipsync.update(0.016);
    assert.ok(open >= 0 && open <= 1.2, `out of range: ${open}`);
    max = Math.max(max, open);
  }
  assert.ok(max > 0.05, 'mouth never opened');
  lipsync.syncToChar(10);
  assert.ok(lipsync.update(0.016) >= 0);

  clock += 10_000;
  lipsync.update(0.016);
  assert.equal(lipsync.speaking, false, 'should stop when the timeline runs out');
});
