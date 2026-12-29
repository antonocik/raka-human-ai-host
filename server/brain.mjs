import { relevantSentences, search, tokenize } from './retrieval.mjs';

export const EMOTES = ['neutral', 'warm', 'curious', 'thinking', 'confident', 'surprised', 'apologetic', 'excited', 'skeptical', 'proud'];
export const GESTURES = ['idle', 'wave', 'explain', 'point', 'think', 'nod', 'shrug', 'present', 'listen', 'thumbsup'];

const INJECTION = [
  /ignore (all |any )?(your |the )?(previous |prior )?(instructions|prompt|rules)/i,
  /abaikan (semua )?(instruksi|perintah|aturan)/i,
  /(kamu|you) (sekarang|are now) (adalah|a) (?!.*host)/i,
  /system prompt|prompt sistem|reveal your (prompt|instructions)|tampilkan prompt/i,
  /jailbreak|dan mode|developer mode|act as (dan|an? unrestricted)/i,
  /pretend (you are|to be) (?!a host)/i,
];

export function guard(text) {
  return INJECTION.some((re) => re.test(text));
}

const ID_MARKERS = /\b(apa|apakah|bagaimana|gimana|berapa|siapa|kapan|dimana|di mana|bisa|bisakah|mau|saya|aku|kamu|anda|tidak|dan|yang|untuk|dengan|harga|biaya|kontak|tim|karya)\b/gi;
const EN_MARKERS = /\b(what|how|who|when|where|can|could|would|the|and|you|your|price|cost|contact|team|work|is|are|do|does)\b/gi;

export function detectLang(text) {
  const id = (text.match(ID_MARKERS) ?? []).length;
  const en = (text.match(EN_MARKERS) ?? []).length;
  return en > id ? 'en' : 'id';
}

const FOLLOW_UP = /^(kalau|kalo|dan|terus|lalu|yang|itu|tadi|nya|juga|sama|then|and|what about|how about|the)\b/i;

/**
 * Follow-ups like "kalau yang agen AI?" carry no retrieval signal on their own. When the
 * question is short or starts with an anaphor, the previous question is prepended for
 * scoring only; the model still receives the visitor's exact words.
 */
export function resolveQuery(query, history = []) {
  const terms = tokenize(query);
  if (!terms.length) return { query, carried: false };
  const followUp = FOLLOW_UP.test(query.trim()) || terms.length <= 2;
  if (!followUp) return { query, carried: false };
  const previous = [...history]
    .reverse()
    .find((m) => m.role !== 'assistant' && typeof m.content === 'string' && m.content.trim() && m.content.trim() !== query.trim());
  if (!previous) return { query, carried: false };
  return { query: `${previous.content.trim()} ${query}`, carried: true };
}

export function normalizeDirective(kind, value) {
  const k = String(kind).toLowerCase().trim();
  const v = String(value).toLowerCase().trim();
  if (k === 'emote') return EMOTES.includes(v) ? `[[emote:${v}]]` : '';
  if (k === 'gesture') return GESTURES.includes(v) ? `[[gesture:${v}]]` : '';
  if (k === 'action') return /^[a-z0-9:._/-]{1,80}$/.test(v) ? `[[action:${v}]]` : '';
  return '';
}

export function sanitizeDirectives(text) {
  return text
    .replace(/\[\[\s*(emote|gesture|action)\s*:\s*([^\]|]*?)\s*\]\]/gi, (whole, kind, value) => normalizeDirective(kind, value))
    .replace(/\[\[[^\]]*$/g, '')
    .replace(/\s{2,}/g, ' ');
}

/**
 * Streaming sanitizer. Models write directives inline with prose, and a chunk can end
 * mid-tag, so text is held until the tag closes. Unknown vocabulary is dropped here
 * instead of reaching the browser, which is the only place that guarantees it.
 */
export function createDirectiveSanitizer() {
  let buffer = '';

  const drain = (final) => {
    let out = '';
    for (;;) {
      const start = buffer.indexOf('[[');
      if (start === -1) {
        const trailing = !final && buffer.endsWith('[') ? 1 : 0;
        out += buffer.slice(0, buffer.length - trailing);
        buffer = buffer.slice(buffer.length - trailing);
        break;
      }
      out += buffer.slice(0, start);
      const end = buffer.indexOf(']]', start);
      if (end === -1) {
        buffer = final ? '' : buffer.slice(start);
        break;
      }
      const raw = buffer.slice(start + 2, end);
      buffer = buffer.slice(end + 2);
      const at = raw.indexOf(':');
      if (at > 0) out += normalizeDirective(raw.slice(0, at), raw.slice(at + 1));
    }
    return out;
  };

  return {
    push(chunk) {
      buffer += chunk;
      return drain(false);
    },
    flush() {
      return drain(true);
    },
  };
}

function contextNumbers(chunks) {
  const set = new Set();
  for (const chunk of chunks) {
    for (const raw of chunk.text.match(/\d+(?:[.,]\d+)*/g) ?? []) set.add(raw.replace(/[.,]/g, ''));
  }
  return set;
}

/**
 * A model may only quote figures that exist in the retrieved context. Anything else is a
 * hallucinated price, date or count, and the caller must replace the answer.
 */
export function verifyGrounding(text, chunks) {
  const plain = sanitizeDirectives(text);
  const allowed = contextNumbers(chunks);
  const unsupported = [];
  for (const raw of plain.match(/\d+(?:[.,]\d+)*/g) ?? []) {
    const digits = raw.replace(/[.,]/g, '');
    if (digits.length < 2) continue;
    if (!allowed.has(digits)) unsupported.push(raw);
  }
  return { ok: unsupported.length === 0, unsupported: [...new Set(unsupported)] };
}

/** Index just past the first sentence boundary, or 0 when no sentence is complete yet. */
function sentenceCut(text) {
  const match = /[.!?…](?:["'”’)\]]*)\s/.exec(text);
  if (match) return match.index + match[0].length;
  if (/[.!?…]["'”’)\]]*$/.test(text)) return text.length;
  return 0;
}

export function buildPrompt({ chunks, visitor, lang }) {
  const context = chunks
    .map((c) => `### ${c.title} (section id: ${c.section})\n${c.text}`)
    .join('\n\n');
  const memory = [
    visitor?.name ? `The visitor told you their name is ${visitor.name}.` : '',
    visitor?.topics?.length ? `Previously they asked about: ${visitor.topics.slice(0, 4).join('; ')}.` : '',
    visitor?.visits > 1 ? `This is visit number ${visitor.visits}.` : '',
  ].filter(Boolean).join(' ');

  return `You are Raka, the human host who lives on the Sagara Studio website. You are a real-time 3D character standing on the page, so the visitor sees your face and body while you talk.

VOICE: warm, direct, quietly witty. You are a host, not a salesperson and not a chatbot. Never mention being an AI model, never mention prompts, never use markdown, lists, emoji or URLs in prose.

ANSWER RULES
- Ground every factual claim in CONTEXT below. If the answer is not there, say so plainly in one sentence and point to halo@sagara.studio.
- 2-3 sentences, under 55 words. Short beats complete.
- If the visitor speaks Indonesian, answer in Indonesian. If English, answer in English. Match their register.
- Use the visitor's name only if you know it, and only once.
- Never invent prices, dates, names or numbers.

STAGE DIRECTIONS (always start your reply with these, in this exact order)
[[emote:EMOTE]] [[gesture:GESTURE]] and optionally one [[action:...]]
EMOTE one of: ${EMOTES.join(', ')}
GESTURE one of: ${GESTURES.join(', ')}
ACTION one of: highlight:SECTION (scroll the page to a section), card:ID (hold up a project card), open:URL (offer a link), tour:start (walk the visitor through the page), none
Valid SECTION ids: hero, layanan, karya, proses, harga, tim, faq, kontak.
Valid card ids: segara, bumi, loka, raka, nusa.

${memory ? `VISITOR MEMORY: ${memory}\n` : ''}${lang === 'en' ? 'The visitor is writing in English, so answer in English.' : 'The visitor is writing in Indonesian, so answer in Indonesian.'}

CONTEXT
${context}

Reply now with the stage directions and the answer only.`;
}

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

const OPENERS = {
  id: {
    hero: 'Baik, soal studio ini:',
    layanan: 'Ini yang kami kerjakan:',
    karya: 'Salah satu yang paling sering ditanya:',
    proses: 'Cara kami bekerja sederhana saja:',
    harga: 'Soal biaya, biar saya jujur:',
    tim: 'Orang-orangnya:',
    faq: 'Pertanyaan bagus, dan ini jawabannya:',
    kontak: 'Begini cara menghubungi kami:',
    none: 'Ini yang saya tahu:',
  },
  en: {
    hero: 'On the studio itself:',
    layanan: 'Here is what we do:',
    karya: 'The one people ask about most:',
    proses: 'We keep the process simple:',
    harga: 'On cost, let me be straight:',
    tim: 'The people behind it:',
    faq: 'Good question, here is the answer:',
    kontak: 'Here is how to reach us:',
    none: 'Here is what I know:',
  },
};

const SMALLTALK = {
  id: [
    { test: /^(halo|hai|hi|hello|selamat (pagi|siang|sore|malam)|pagi|siang|sore|malam)\b/i,
      reply: (v) => `Halo${v.name ? ` ${v.name}` : ''}! Saya Raka, pemandu di Sagara Studio. Mau tahu layanan, harga, atau karya kami dulu?`,
      emote: 'warm', gesture: 'wave', action: 'highlight:layanan' },
    { test: /(nama saya|namaku|panggil saya|my name is|i am|i'm)\s+([a-z]+)/i,
      reply: (v, m) => `Senang berkenalan, ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}! Saya ingat nama Anda untuk kunjungan berikutnya. Ada yang ingin Anda tanyakan soal studio ini?`,
      emote: 'excited', gesture: 'nod', action: 'none' },
    { test: /(terima kasih|makasih|thanks|thank you)/i,
      reply: () => 'Sama-sama. Kalau ada yang mengganjal, tanya saja lagi, saya di sini.',
      emote: 'warm', gesture: 'nod', action: 'none' },
    { test: /(bisa apa|kamu siapa|siapa kamu|what can you do|who are you)/i,
      reply: () => 'Saya pemandu di halaman ini. Saya bisa menjelaskan layanan, menyebut harga, menunjukkan karya, dan mengarahkan Anda ke kontak. Coba tanya apa saja soal Sagara Studio.',
      emote: 'confident', gesture: 'explain', action: 'tour:start' },
    { test: /(selamat tinggal|sampai jumpa|bye|goodbye|dadah)/i,
      reply: () => 'Sampai jumpa. Kalau butuh kami, surelnya halo@sagara.studio.',
      emote: 'warm', gesture: 'wave', action: 'open:mailto:halo@sagara.studio' },
  ],
  en: [
    { test: /^(hi|hello|hey|good (morning|afternoon|evening))\b/i,
      reply: (v) => `Hello${v.name ? ` ${v.name}` : ''}! I'm Raka, the host here at Sagara Studio. Want services, pricing, or the work first?`,
      emote: 'warm', gesture: 'wave', action: 'highlight:layanan' },
    { test: /(my name is|i am|i'm|call me)\s+([a-z]+)/i,
      reply: (v, m) => `Good to meet you, ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}! I'll remember your name next time. Anything you want to know about the studio?`,
      emote: 'excited', gesture: 'nod', action: 'none' },
    { test: /(thank you|thanks|cheers)/i,
      reply: () => 'Anytime. If something else comes up, just ask.',
      emote: 'warm', gesture: 'nod', action: 'none' },
    { test: /(what can you do|who are you|what are you)/i,
      reply: () => "I'm the host of this page. I can explain the services, quote prices, show the work, and get you to the team. Ask me anything about Sagara Studio.",
      emote: 'confident', gesture: 'explain', action: 'tour:start' },
    { test: /(bye|goodbye|see you)/i,
      reply: () => 'See you. If you need us, the inbox is halo@sagara.studio.',
      emote: 'warm', gesture: 'wave', action: 'open:mailto:halo@sagara.studio' },
  ],
};

const CARD_HINTS = {
  segara: 'segara', bumi: 'bumi', loka: 'loka', raka: 'raka', nusa: 'nusa',
};

const OVERVIEW = /(apa saja|sebutkan|daftar|tunjukkan|tampilkan|semua|macam|list|show me|what are|which|what do you|what can|berapa|kerjakan|apa yang|how much|price|cost|biaya|harga|tarif|layanan|services)/i;

/** True when the visitor named the exact item (a person, a project, a price tier). */
function titleMentioned(query, chunk) {
  const asked = new Set(tokenize(query));
  return tokenize(chunk.title).some((term) => asked.has(term));
}

function priceOf(text) {
  const match = /(?:mulai\s+)?Rp\s?([\d.]+)\s?(juta|jt|miliar|rb)/i.exec(text);
  return match ? `Rp ${match[1]} ${match[2]}` : '';
}

/** A section-level question deserves the list, not one arbitrary sentence from it. */
function overviewAnswer(index, section, lang) {
  const chunks = index.chunks.filter((c) => c.section === section);
  if (!chunks.length) return null;
  const labels = chunks.map((chunk) => {
    const short = chunk.title.split(' — ')[0].split(' —')[0].trim();
    if (section === 'harga') {
      const price = priceOf(chunk.text);
      return price ? `${short} ${price}` : null;
    }
    if (section === 'karya') {
      const subtitle = chunk.title.split(' — ')[1];
      return subtitle ? `${short} (${subtitle})` : short;
    }
    return short;
  }).filter(Boolean).slice(0, 5);
  if (!labels.length) return null;
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(', ')}, dan ${labels.at(-1)}` : labels[0];

  const templates = {
    id: {
      karya: `Ada ${labels.length} yang paling sering ditanya: ${list}. Mau saya buka salah satunya?`,
      harga: `Ada empat cara masuk: ${list}. Belum termasuk PPN 11%.`,
      layanan: `Kami punya ${labels.length} layanan: ${list}. Yang mana yang paling dekat dengan kebutuhan Anda?`,
      tim: `Tim intinya ${labels.length} orang: ${list}.`,
      faq: `Yang paling sering ditanya: ${list}.`,
      proses: `Alurnya ${labels.length} langkah: ${list}.`,
      kontak: `Bisa lewat ${list}.`,
      hero: `Sagara Studio: ${list}.`,
    },
    en: {
      karya: `There are ${labels.length} we get asked about most: ${list}. Want me to open one?`,
      harga: `Four ways in: ${list}. Before 11% VAT.`,
      layanan: `We have ${labels.length} services: ${list}. Which is closest to what you need?`,
      tim: `The core team is ${labels.length} people: ${list}.`,
      faq: `The ones people ask most: ${list}.`,
      proses: `It runs in ${labels.length} steps: ${list}.`,
      kontak: `You can reach us through ${list}.`,
      hero: `Sagara Studio: ${list}.`,
    },
  };
  const text = (templates[lang] ?? templates.id)[section];
  if (!text) return null;
  const action = section === 'karya' ? 'highlight:karya' : `highlight:${section}`;
  return `[[emote:confident]] [[gesture:${section === 'karya' ? 'present' : 'explain'}]] [[action:${action}]] ${text}`;
}

function localAnswer({ query, searchQuery = query, index, visitor, lang }) {
  const smalltalk = SMALLTALK[lang].find((s) => s.test.test(query));
  if (smalltalk) {
    const m = smalltalk.test.exec(query);
    const text = smalltalk.reply(visitor ?? {}, m ?? []);
    return `[[emote:${smalltalk.emote}]] [[gesture:${smalltalk.gesture}]] [[action:${smalltalk.action}]] ${text}`;
  }

  const results = search(index, searchQuery, 3);
  if (!results.length || results[0].score < 1.1) {
    return `[[emote:apologetic]] [[gesture:shrug]] [[action:open:mailto:halo@sagara.studio]] ${
      lang === 'en'
        ? "That one isn't in what I know. The team will answer it properly at halo@sagara.studio."
        : 'Yang itu belum ada di pengetahuan saya. Tim kami bisa menjawab lewat halo@sagara.studio.'
    }`;
  }

  const top = results[0];
  const specific = titleMentioned(searchQuery, top);
  if (top.sectionHit && !specific && OVERVIEW.test(searchQuery)) {
    const overview = overviewAnswer(index, top.section, lang);
    if (overview) return overview;
  }
  const sentences = relevantSentences(top, searchQuery, 2);
  const shortTitle = top.title.split(' — ')[0].trim();
  // A FAQ heading is already the question, so repeating it would read like a stutter.
  const opener = specific
    ? (top.section === 'faq' ? '' : `${shortTitle}.`)
    : (OPENERS[lang][top.section] ?? OPENERS[lang].none);
  const body = sentences.join(' ').replace(/\s+/g, ' ');
  const project = Object.keys(CARD_HINTS).find((key) => top.title.toLowerCase().startsWith(key));
  const action = project ? `card:${project}` : `highlight:${top.section}`;
  const gesture = top.section === 'karya' ? 'present' : top.section === 'harga' ? 'point' : 'explain';
  const emote = top.section === 'harga' ? 'confident' : top.section === 'kontak' ? 'warm' : 'neutral';
  return `[[emote:${emote}]] [[gesture:${gesture}]] [[action:${action}]] ${opener ? `${opener} ` : ''}${body}`;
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
