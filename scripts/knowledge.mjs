import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContentDocs } from '../server/retrieval.mjs';
import { buildChunks } from '../public/js/core/retrieval-core.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const bundlePath = path.join(root, 'public', 'data', 'knowledge.json');

/** The browser rebuilds chunks from these documents with the exact server code path. */
export function createBundle(dir = path.join(root, 'content')) {
  const docs = readContentDocs(dir).map((doc) => ({
    file: doc.file,
    meta: doc.meta,
    body: doc.body,
    sections: doc.sections,
  }));
  const { chunks, issues } = buildChunks(docs);
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    docs,
    chunks: chunks.length,
    sections: Object.fromEntries(chunks.reduce((map, chunk) => map.set(chunk.section, (map.get(chunk.section) ?? 0) + 1), new Map())),
    issues,
  };
}

export function writeBundle(file = bundlePath, dir) {
  const bundle = createBundle(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(bundle, null, 2)}\n`);
  return bundle;
}
