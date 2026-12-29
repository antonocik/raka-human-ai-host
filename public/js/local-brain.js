import { detectLang, guard, guardReply, localAnswer, resolveQuery, verifyGrounding } from './core/brain-core.mjs';
import { search } from './core/retrieval-core.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Same event contract as the SSE endpoint (`meta` → `delta`* → `stats` → `done`), so the
 * agent does not care whether answers come from the server or from the page itself.
 */
export function createLocalBrain({ index, delay = 10, now = () => Date.now() } = {}) {
  if (!index?.chunks?.length) throw new Error('createLocalBrain butuh indeks pengetahuan.');

  return {
    providers: ['browser'],
    name: 'browser-grounded',

    async *stream({ query, history = [], visitor = {}, signal }) {
      const started = now();
      const lang = detectLang(query);

      if (guard(query)) {
        yield { type: 'meta', provider: 'guard', lang, sources: [] };
        yield { type: 'delta', value: `[[emote:skeptical]] [[gesture:shrug]] [[action:highlight:karya]] ${guardReply(lang)}` };
        yield { type: 'stats', ms: now() - started };
        yield { type: 'done' };
        return;
      }

      const resolved = resolveQuery(query, history);
      const chunks = search(index, resolved.query, 4);
      yield {
        type: 'meta',
        provider: null,
        lang,
        confidence: chunks[0]?.confidence ?? 0,
        carried: resolved.carried,
        sources: chunks.slice(0, 3).map((chunk) => ({ title: chunk.title, section: chunk.section })),
      };

      const answer = localAnswer({ query, searchQuery: resolved.query, index, visitor, lang });
      const check = verifyGrounding(answer, chunks);
      if (!check.ok) yield { type: 'grounding', ok: false, unsupported: check.unsupported, provider: 'browser' };

      for (const word of answer.split(/(\s+)/)) {
        if (signal?.aborted) return;
        if (!word) continue;
        yield { type: 'delta', value: word, provider: 'browser' };
        if (word.trim() && delay) await sleep(delay);
      }

      yield { type: 'stats', ms: now() - started };
      yield { type: 'done' };
    },
  };
}
