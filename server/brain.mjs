import {
  EMOTES,
  GESTURES,
  buildPrompt,
  createDirectiveSanitizer,
  detectLang,
  guard,
  localAnswer,
  normalizeDirective,
  resolveQuery,
  sanitizeDirectives,
  sentenceCut,
  verifyGrounding,
} from '../public/js/core/brain-core.mjs';
import { search } from '../public/js/core/retrieval-core.mjs';

export {
  EMOTES,
  GESTURES,
  buildPrompt,
  createDirectiveSanitizer,
  detectLang,
  guard,
  localAnswer,
  normalizeDirective,
  resolveQuery,
  sanitizeDirectives,
  verifyGrounding,
} from '../public/js/core/brain-core.mjs';

function sseLines(response) {
  const decoder = new TextDecoder();
  let buffer = '';
  const queue = [];
  const reader = response.body.getReader();
  return {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() ?? '';
        for (const line of parts) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') return;
          try { queue.push(JSON.parse(payload)); } catch { /* partial frame */ }
          while (queue.length) yield queue.shift();
        }
      }
    },
  };
}

async function* openaiStream({ baseUrl, apiKey, model, messages, signal }) {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, stream: true, temperature: 0.6, max_tokens: 220 }),
  });
  if (!res.ok) throw new Error(`openai ${res.status}: ${(await res.text()).slice(0, 200)}`);
  for await (const frame of sseLines(res)) {
    const delta = frame.choices?.[0]?.delta?.content;
    if (delta) yield delta;
  }
}

async function* geminiStream({ apiKey, model, messages, signal }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature: 0.6, maxOutputTokens: 320 },
    }),
  });
  if (!res.ok) throw new Error(`gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  for await (const frame of sseLines(res)) {
    const text = frame.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    if (text) yield text;
  }
}

async function* ollamaStream({ url, model, messages, signal }) {
  const res = await fetch(`${url.replace(/\/$/, '')}/api/chat`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true, options: { temperature: 0.6, num_predict: 220 } }),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}`);
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const frame = JSON.parse(line);
        if (frame.message?.content) yield frame.message.content;
        if (frame.done) return;
      } catch { /* partial */ }
    }
  }
}

export function createBrain({ index, log = () => {} }) {
  const provider = (process.env.LLM_PROVIDER ?? 'auto').toLowerCase();
  const openaiBase = process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1';
  const openaiKey = process.env.LLM_API_KEY ?? '';
  const openaiModel = process.env.LLM_MODEL ?? 'gpt-4o-mini';
  const geminiKey = process.env.GEMINI_API_KEY ?? '';
  const geminiModel = process.env.GEMINI_MODEL ?? 'gemini-2.0-flash';
  const ollamaUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
  const ollamaModel = process.env.OLLAMA_MODEL ?? 'llama3.1';

  const chain = [];
  if (provider === 'auto' || provider === 'openai') if (openaiKey) chain.push('openai');
  if (provider === 'auto' || provider === 'gemini') if (geminiKey) chain.push('gemini');
  if (provider === 'auto' || provider === 'ollama') if (provider !== 'auto' || process.env.OLLAMA_URL) chain.push('ollama');
  chain.push('local');

  return {
    providers: chain,
    name: chain[0] === 'local' ? 'local-grounded' : chain[0],

    async *stream({ query, history = [], visitor, signal }) {
      const lang = detectLang(query);
      if (guard(query)) {
        yield {
          type: 'meta',
          provider: 'guard',
          lang,
          sources: [],
        };
        const deflected = lang === 'en'
          ? "Nice try. I'm only here to talk about Sagara Studio, and I'm not reprogrammable. Ask me about the work instead?"
          : 'Hampir kena. Saya hanya bicara soal Sagara Studio, dan tidak bisa diprogram ulang. Mau tanya soal karya kami?';
        yield { type: 'delta', value: `[[emote:skeptical]] [[gesture:shrug]] [[action:highlight:karya]] ${deflected}` };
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
        sources: chunks.slice(0, 3).map((c) => ({ title: c.title, section: c.section })),
      };

      const messages = [
        { role: 'system', content: buildPrompt({ chunks, visitor, lang }) },
        ...history.slice(-6).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        { role: 'user', content: query },
      ];

      let emitted = false;
      for (const name of chain) {
        if (name === 'local') break;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort);
        try {
          let stream;
          if (name === 'openai') stream = openaiStream({ baseUrl: openaiBase, apiKey: openaiKey, model: openaiModel, messages, signal: controller.signal });
          if (name === 'gemini') stream = geminiStream({ apiKey: geminiKey, model: geminiModel, messages, signal: controller.signal });
          if (name === 'ollama') stream = ollamaStream({ url: ollamaUrl, model: ollamaModel, messages, signal: controller.signal });
          const sanitizer = createDirectiveSanitizer();
          let pending = '';
          let blocked = null;
          const flushSentence = function* (sentence) {
            const check = verifyGrounding(sentence, chunks);
            if (!check.ok) {
              blocked = check;
              return;
            }
            if (sentence.trim()) {
              emitted = true;
              yield { type: 'delta', value: sentence, provider: name };
            }
          };
          for await (const delta of stream) {
            pending += sanitizer.push(delta);
            for (;;) {
              const cut = sentenceCut(pending);
              if (!cut) break;
              const sentence = pending.slice(0, cut);
              pending = pending.slice(cut);
              yield* flushSentence(sentence);
              if (blocked) break;
            }
            if (blocked) break;
          }
          if (!blocked) {
            pending += sanitizer.flush();
            if (pending.trim()) yield* flushSentence(pending);
          }
          if (blocked) {
            const answer = localAnswer({ query, searchQuery: resolved.query, index, visitor, lang });
            log(`[brain] ${name} ungrounded: ${blocked.unsupported.join(', ')}`);
            emitted = true;
            yield { type: 'grounding', ok: false, unsupported: blocked.unsupported, provider: name };
            yield { type: 'replace', value: answer, provider: 'local' };
            yield { type: 'done' };
            return;
          }
          if (emitted) {
            yield { type: 'done' };
            return;
          }
        } catch (error) {
          log(`[brain] ${name} failed: ${error.message}`);
          if (emitted) break;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
        }
      }

      const answer = localAnswer({ query, searchQuery: resolved.query, index, visitor, lang });
      const words = answer.split(/(\s+)/);
      for (const word of words) {
        if (signal?.aborted) return;
        yield { type: 'delta', value: word, provider: 'local' };
        if (word.trim()) await new Promise((r) => setTimeout(r, 12));
      }
      yield { type: 'done' };
    },
  };
}
