const STOPWORDS = new Set(`a an the of to in on at for with and or but is are was were be been am
i you he she it we they me my your our their this that these those from by as not no do does did
can could should would will just about into over under than then there here what which who whom
how why when where if so such very much many more most some any all
ada adalah akan atau juga karena bisa cara dalam dan dari dengan di itu ini jika juga kami kita
kamu anda saya aku dia mereka nya yang untuk pada tidak bukan sudah telah belum masih saja lebih
sangat para serta oleh sebagai tanpa antara atas bawah lagi hanya perlu ingin mau harus dapat
seperti kalau apakah bagaimana kenapa siapa kapan dimana berapa halo hai terima kasih
`.split(/\s+/).filter(Boolean));

const SUFFIXES = ['nya', 'kah', 'lah', 'pun', 'ku', 'mu'];
// Indonesian attaches verbs with a prefix, so the same idea shows up as "hubungi" in a
// document and "menghubungi" in a question. Stripping a known prefix (never below three
// letters) keeps both forms in the same bucket without a real stemmer.
const PREFIXES = ['menge', 'meng', 'meny', 'men', 'mem', 'me', 'ber', 'ter', 'per'];

function stripPrefix(w) {
  for (const prefix of PREFIXES) {
    if (w.startsWith(prefix) && w.length - prefix.length >= 4) return w.slice(prefix.length);
  }
  return w;
}

function normalize(word) {
  let w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const suffix of SUFFIXES) {
    if (w.length - suffix.length >= 3 && w.endsWith(suffix)) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  return stripPrefix(w);
}

export function tokenize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1)
    .map(normalize)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

export function parseFrontMatter(raw) {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  if (!match) return { meta: {}, body: raw };
  const meta = {};
  for (const line of match[1].split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { meta, body: raw.slice(match[0].length) };
}

export function splitSections(body) {
  const lines = body.split('\n');
  const sections = [];
  let current = { heading: '', lines: [] };
  for (const line of lines) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) {
      if (current.lines.join('').trim()) sections.push(current);
      current = { heading: h[1].trim(), lines: [] };
    } else if (!/^#\s+/.test(line)) {
      current.lines.push(line);
    }
  }
  if (current.lines.join('').trim()) sections.push(current);
  return sections.map((s) => ({ ...s, text: s.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() }));
}

export const VALID_SECTIONS = ['hero', 'layanan', 'karya', 'proses', 'harga', 'tim', 'faq', 'kontak'];

/**
 * One document object per content file, already parsed. The server reads the files and
 * the browser reads the generated JSON, but both feed this same function so the chunks
 * (and therefore the answers) are identical.
 */
export function buildChunks(docs) {
  const chunks = [];
  const issues = [];
  const ids = new Set();
  for (const doc of docs) {
    const { file, meta } = doc;
    for (const field of ['id', 'title', 'section', 'tags']) {
      if (!meta[field]) issues.push(`${file}: front-matter "${field}" kosong`);
    }
    if (meta.section && !VALID_SECTIONS.includes(meta.section)) {
      issues.push(`${file}: section "${meta.section}" tidak dikenal`);
    }
    if (meta.id && ids.has(meta.id)) issues.push(`${file}: id "${meta.id}" duplikat`);
    if (meta.id) ids.add(meta.id);
    const tags = (meta.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean);
    const docTitle = (/^#\s+(.*)$/m.exec(doc.body)?.[1] ?? meta.title ?? file).trim();
    doc.sections.forEach((section, i) => {
      const title = section.heading || docTitle;
      const text = section.text;
      if (!text) return;
      // Document tags describe the document, so only its first chunk carries them. Giving
      // every section the full tag list lets an unrelated short section outrank the one
      // that actually explains the topic.
      const docTags = i === 0 ? tags.join(' ') : '';
      const tokens = tokenize(`${title} ${title} ${text} ${docTags} ${meta.section ?? ''}`);
      chunks.push({
        id: `${meta.id ?? file}-${i}`,
        docId: meta.id ?? file,
        section: meta.section ?? meta.id ?? 'hero',
        docTitle,
        title,
        text,
        tags,
        tokens,
        length: tokens.length,
      });
    });
  }
  return { chunks, issues };
}

export function indexChunks(chunks, issues = []) {
  const df = new Map();
  for (const chunk of chunks) {
    for (const term of new Set(chunk.tokens)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const avgLength = chunks.reduce((sum, c) => sum + c.length, 0) / Math.max(chunks.length, 1);
  const sections = {};
  for (const chunk of chunks) sections[chunk.section] = (sections[chunk.section] ?? 0) + 1;
  return { chunks, df, avgLength, size: chunks.length, sections, issues };
}

const K1 = 1.35;
const B = 0.72;

// A query that names a section should prefer that section's chunks, even when a short
// chunk elsewhere happens to repeat one of the words.
export const SECTION_SYNONYMS = {
  hero: ['studio', 'tentang', 'profil', 'siapa', 'about', 'company'],
  layanan: ['layanan', 'jasa', 'service', 'services', 'bantuan', 'kerjakan', 'menawarkan', 'offer'],
  karya: ['karya', 'portofolio', 'proyek', 'studi', 'kasus', 'work', 'portfolio', 'project'],
  proses: ['proses', 'tahapan', 'alur', 'timeline', 'process', 'how'],
  harga: ['harga', 'biaya', 'tarif', 'budget', 'price', 'pricing', 'cost'],
  tim: ['tim', 'orang', 'team', 'people', 'founder'],
  faq: ['faq', 'garansi', 'revisi', 'syarat'],
  kontak: ['kontak', 'hubungi', 'contact', 'email', 'telepon', 'alamat', 'lokasi'],
};

/** Adjacent token pairs, so "harga agen" scores higher than two scattered words. */
function bigrams(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length - 1; i += 1) out.push(`${tokens[i]} ${tokens[i + 1]}`);
  return out;
}

/** Raw BM25 saturates slowly; this squashes it to a 0..1 number the caller can judge. */
function toConfidence(score) {
  return Number((score / (score + 8)).toFixed(3));
}

export function search(index, query, limit = 5) {
  const terms = tokenize(query);
  if (!terms.length) return [];
  const unique = [...new Set(terms)];
  const queryPairs = new Set(bigrams(terms));
  const N = index.chunks.length;
  const scored = index.chunks.map((chunk) => {
    const tf = new Map();
    for (const t of chunk.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    const matched = [];
    for (const term of unique) {
      const f = tf.get(term) ?? 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - (index.df.get(term) ?? 0) + 0.5) / ((index.df.get(term) ?? 0) + 0.5));
      score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * chunk.length) / index.avgLength)));
      matched.push(term);
    }
    let phrase = 0;
    if (queryPairs.size) {
      const chunkPairs = new Set(bigrams(chunk.tokens));
      for (const pair of queryPairs) if (chunkPairs.has(pair)) phrase += 1;
      phrase /= queryPairs.size;
    }
    const coverage = matched.length / unique.length;
    const synonyms = SECTION_SYNONYMS[chunk.section] ?? [];
    const sectionHit = unique.some((t) => synonyms.includes(t));
    const total = score * (0.55 + 0.45 * coverage) * (sectionHit ? 1.75 : 1) * (1 + 0.3 * phrase);
    return {
      ...chunk,
      score: total,
      confidence: toConfidence(total),
      phrase,
      coverage,
      matched,
      sectionHit,
    };
  });
  return scored
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function relevantSentences(chunk, query, max = 3) {
  const terms = new Set(tokenize(query));
  const sentences = chunk.text
    .replace(/\n+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
  const ranked = sentences.map((sentence, i) => {
    const tokens = tokenize(sentence);
    const hits = tokens.filter((t) => terms.has(t)).length;
    return { sentence, i, score: hits / Math.sqrt(tokens.length || 1) };
  });
  const picked = ranked
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((s) => s.sentence);
  return picked.length ? picked : [chunk.text.split(/(?<=[.!?])\s+/)[0]];
}

export function contextBlock(results) {
  return results
    .map((r) => `### ${r.title} (bagian: ${r.section})\n${r.text}`)
    .join('\n\n');
}
