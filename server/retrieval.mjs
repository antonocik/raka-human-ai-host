import fs from 'node:fs';
import path from 'node:path';
import {
  buildChunks,
  indexChunks,
  parseFrontMatter,
  splitSections,
} from '../public/js/core/retrieval-core.mjs';

export {
  SECTION_SYNONYMS,
  VALID_SECTIONS,
  contextBlock,
  indexChunks,
  parseFrontMatter,
  relevantSentences,
  search,
  splitSections,
  tokenize,
} from '../public/js/core/retrieval-core.mjs';

/** Read every markdown file once; the browser gets the same shape from generated JSON. */
export function readContentDocs(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => {
      const raw = fs.readFileSync(path.join(dir, file), 'utf8');
      const { meta, body } = parseFrontMatter(raw);
      return { file, meta, body, sections: splitSections(body) };
    });
}

export function buildIndex(dir) {
  const { chunks, issues } = buildChunks(readContentDocs(dir));
  return indexChunks(chunks, issues);
}
