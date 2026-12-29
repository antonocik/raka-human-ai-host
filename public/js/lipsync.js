/**
 * Lip-sync: text -> viseme timeline -> per-frame mouth shape.
 *
 * No phoneme dictionary is available in the browser, so the timeline is built from
 * orthography: vowel groups become syllables, the onset consonant picks the aperture,
 * punctuation becomes a pause. It is a heuristic, but it tracks speech closely enough
 * to read as real lip movement, and it needs zero network requests.
 *
 * When the browser's speech engine reports word boundaries we re-anchor the timeline to
 * the real clock, so the mouth stays in sync with the voice instead of drifting.
 */

const VOWEL_OPEN = { a: 1, e: 0.62, i: 0.34, o: 0.82, u: 0.36, y: 0.3 };
const ONSET_OPEN = { m: 0.02, b: 0.04, p: 0.02, f: 0.14, v: 0.14, s: 0.12, z: 0.12, t: 0.22, d: 0.22, n: 0.16, l: 0.3, k: 0.26, g: 0.26, r: 0.34, h: 0.34, j: 0.3, w: 0.22, c: 0.14, x: 0.2, q: 0.24 };
const PAUSE_MS = { ',': 110, ';': 130, ':': 120, '.': 260, '!': 260, '?': 260, '—': 180, '-': 60 };

const SECONDS_PER_SYLLABLE = 0.185;

function syllables(word) {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  return groups ? groups.length : 1;
}

function onsetOf(word) {
  const first = word.toLowerCase().match(/[a-z]/);
  if (!first) return 0.3;
  return ONSET_OPEN[first[0]] ?? 0.34;
}

function vowelOpenOf(word) {
  const groups = word.toLowerCase().match(/[aeiouy]+/g);
  if (!groups) return 0.02;
  let sum = 0;
  for (const group of groups) sum += VOWEL_OPEN[group[0]] ?? 0.5;
  return sum / groups.length;
}

/**
 * @param {string} text
 * @param {{rate?: number}} [options]
 * @returns {{segments: {t: number, dur: number, open: number, energy: number}[], duration: number, charTimes: number[]}}
 */
export function buildTimeline(text, { rate = 1 } = {}) {
  const segments = [];
  const charTimes = new Array(text.length + 1).fill(0);
  const scale = 1 / Math.max(0.5, rate);
  let t = 0;

  // All times are in seconds.
  const push = (dur, open, energy) => {
    const length = dur * scale;
    segments.push({ t, dur: length, open, energy });
    t += length;
  };

  push(0.02, 0, 0);

  const tokens = text.match(/[A-Za-zÀ-ÿ']+|[0-9]+|[.,;:!?—\-]|\s+/g) ?? [];
  let cursor = 0;
  for (const token of tokens) {
    charTimes[cursor] = t;
    cursor += token.length;
    if (/^\s+$/.test(token)) {
      push(0.03, 0.02, 0.05);
      continue;
    }
    if (PAUSE_MS[token] !== undefined) {
      push(PAUSE_MS[token] / 1000, 0, 0);
      continue;
    }
    if (/^[0-9]+$/.test(token)) {
      for (const digit of token) {
        push(SECONDS_PER_SYLLABLE, 0.45 + (Number(digit) % 4) * 0.1, 0.6);
      }
      push(0.05, 0.05, 0.1);
      continue;
    }
    const count = syllables(token);
    const open = vowelOpenOf(token);
    const onset = onsetOf(token);
    const per = SECONDS_PER_SYLLABLE * (1 + Math.min(2, token.length - 4) * 0.02);
    for (let i = 0; i < count; i += 1) {
      const jitter = 0.88 + ((i * 37 + token.length * 11) % 13) / 42;
      push(per * 0.42, onset * jitter, 0.55);
      push(per * 0.58, Math.min(1, open * jitter), 1);
    }
    push(0.04, 0.06, 0.12);
  }
  charTimes[text.length] = t;
  // Forward-fill so every index has a time, which is what boundary events report.
  for (let i = 1; i <= text.length; i += 1) {
    if (!charTimes[i]) charTimes[i] = charTimes[i - 1];
  }
  return { segments, duration: t, charTimes };
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const smooth = (v) => v * v * (3 - 2 * v);

export class LipSync {
  /** `now` is injectable so the timeline can be tested without waiting in real time. */
  constructor({ now = () => performance.now() } = {}) {
    this.now = now;
    this.timeline = null;
    this.startedAt = 0;
    this.offset = 0;
    this.open = 0;
    this.energy = 0;
    this.velocity = 0;
    this.speaking = false;
  }

  start(text, { rate = 1 } = {}) {
    this.timeline = buildTimeline(text, { rate });
    this.startedAt = this.now();
    this.offset = 0;
    this.speaking = true;
  }

  /** Re-anchor to a real word boundary reported by the speech engine. */
  syncToChar(charIndex) {
    if (!this.timeline) return;
    const expected = this.timeline.charTimes[Math.min(charIndex, this.timeline.charTimes.length - 1)] ?? 0;
    const actual = (this.now() - this.startedAt) / 1000;
    this.offset = clamp(actual - expected, -0.4, 0.4);
  }

  stop() {
    this.speaking = false;
    this.timeline = null;
    this.offset = 0;
  }

  /** @param {number} dt seconds */
  update(dt) {
    let target = 0;
    let energyTarget = 0;
    if (this.speaking && this.timeline) {
      const t = (this.now() - this.startedAt) / 1000 - this.offset;
      const segments = this.timeline.segments;
      if (t >= this.timeline.duration) {
        this.speaking = false;
      } else {
        let lo = 0;
        let hi = segments.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (segments[mid].t + segments[mid].dur <= t) lo = mid + 1;
          else if (segments[mid].t > t) hi = mid - 1;
          else {
            const seg = segments[mid];
            const p = smooth(clamp((t - seg.t) / seg.dur, 0, 1));
            target = seg.open * (0.65 + 0.35 * Math.sin(Math.PI * p));
            energyTarget = seg.energy;
            break;
          }
        }
      }
    }
    // critically damped spring keeps the jaw from snapping between visemes
    const stiffness = 320;
    const damping = 2 * Math.sqrt(stiffness) * 0.85;
    const accel = (target - this.open) * stiffness - this.velocity * damping;
    this.velocity += accel * dt;
    this.open = clamp(this.open + this.velocity * dt, 0, 1.2);
    this.energy += (energyTarget - this.energy) * clamp(dt * 8, 0, 1);
    return this.open;
  }
}
