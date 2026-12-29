import { buildChunks, indexChunks } from './core/retrieval-core.mjs';

export const KNOWLEDGE_URL = new URL('../../data/knowledge.json', import.meta.url);

export function indexFromBundle(bundle) {
  if (!bundle?.docs?.length) throw new Error('Bundel pengetahuan kosong.');
  const { chunks, issues } = buildChunks(bundle.docs);
  return {
    ...indexChunks(chunks, [...(bundle.issues ?? []), ...issues]),
    version: bundle.version,
    generatedAt: bundle.generatedAt,
  };
}

let pending = null;

/** Cached so the panel, the service worker, and a second question share one fetch. */
export function loadKnowledge({ url = KNOWLEDGE_URL, fetchImpl = fetch } = {}) {
  if (!pending) {
    pending = fetchImpl(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Pengetahuan tidak bisa dimuat (${res.status}).`);
        return res.json();
      })
      .then(indexFromBundle)
      .catch((error) => {
        pending = null;
        throw error;
      });
  }
  return pending;
}
