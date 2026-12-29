export const ASK_PARAMS = ['ask', 'tanya'];

/** `?ask=berapa+biayanya` opens the panel with that question already sent. */
export function parseAsk(search) {
  const params = new URLSearchParams(search ?? '');
  for (const key of ASK_PARAMS) {
    const raw = params.get(key);
    if (!raw) continue;
    const text = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text) return text;
  }
  return null;
}

export function askUrl(href, question) {
  const url = new URL(href);
  for (const key of ASK_PARAMS) url.searchParams.delete(key);
  url.searchParams.set('ask', String(question ?? '').trim());
  url.hash = '';
  return url.toString();
}
