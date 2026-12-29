const ABBREVIATIONS = new Set([
  'jl', 'no', 'sdr', 'sbr', 'vs', 'dst', 'dll', 'dsb', 'prof', 'dr', 'ir', 'bpk', 'ibu',
  'eg', 'ie', 'mr', 'mrs', 'ms', 'jr', 'sr', 'st', 'inc', 'ltd', 'co', 'rp', 'hal', 'yth',
]);

const CLOSERS = new Set(['"', "'", '”', '’', ')', ']']);

const isDigit = (ch) => ch >= '0' && ch <= '9';
const isLetter = (ch) => /[a-z]/i.test(ch);

function wordBefore(text, dotIndex) {
  let start = dotIndex;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  return text.slice(start, dotIndex).toLowerCase();
}

/**
 * A period is a sentence end only when it is not part of a decimal, an email or host,
 * a known abbreviation, or a lowercase continuation. Speech that splits mid-address
 * sounds broken, and streaming gives us no chance to fix it afterwards.
 */
function boundaryAt(text, index) {
  const mark = text[index];
  if (mark !== '.' && mark !== '!' && mark !== '?' && mark !== '…') return 0;

  if (mark === '.' && isDigit(text[index - 1] ?? '') && isDigit(text[index + 1] ?? '')) return 0;
  if (mark === '.' && isLetter(text[index + 1] ?? '')) return 0;
  if (mark === '.' && ABBREVIATIONS.has(wordBefore(text, index))) return 0;

  let end = index + 1;
  while (end < text.length && CLOSERS.has(text[end])) end += 1;
  if (end >= text.length) return end;
  if (!/\s/.test(text[end])) return 0;

  let next = end;
  while (next < text.length && /\s/.test(text[next])) next += 1;
  if (mark === '.' && next < text.length && /[a-z]/.test(text[next])) return 0;
  return end;
}

export function splitSentences(text) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const cut = boundaryAt(text, i);
    if (!cut) continue;
    const sentence = text.slice(start, cut).trim();
    if (sentence) sentences.push(sentence);
    start = cut;
    i = cut - 1;
  }
  return { sentences, rest: text.slice(start).trim() };
}

/** Streaming variant: a sentence is released only once its boundary is known. */
export class SentenceSplitter {
  constructor() {
    this.buffer = '';
  }

  reset() {
    this.buffer = '';
  }

  push(chunk) {
    this.buffer += chunk;
    const { sentences, rest } = splitSentences(this.buffer);
    this.buffer = rest;
    return sentences;
  }

  flush() {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest ? [rest] : [];
  }
}
