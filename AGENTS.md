# AGENTS.md

Repository knowledge for future agent sessions. Read this before editing.

## What this project is

A single-page marketing site for a fictional design studio (Sagara Studio) with a 3D human agent ("Raka") embedded in the hero. The agent streams answers over SSE, speaks with lip-sync, and drives page actions through inline directives.

## Commands

```bash
npm start                 # dev server on :12000 (PORT env overrides)
npm test                  # node --test tests/*.test.mjs — 67 tests, no deps
node --check server/brain.mjs
node --input-type=module --check < public/js/main.js   # browser ESM syntax check
```

There is no bundler and no runtime dependency. `public/vendor/three/` holds three.js r180 as ESM, imported through the import map in `public/index.html`.

## Architecture map

- `server/index.mjs` — HTTP + SSE, static serving (ETag, gzip/brotli, CSP nonce), rate limit, metrics, path safety. Streams `meta` → `delta`* → `stats` → `done`, or `grounding` → `replace` when the model invents a figure.
- `server/brain.mjs` — persona, guardrail, `localAnswer` (deterministic answer composer), `resolveQuery` (follow-up carry-over), `createDirectiveSanitizer` (chunk-safe), `verifyGrounding`, `overviewAnswer` for section-level questions.
- `server/retrieval.mjs` — BM25 (`K1 = 1.35`, `B = 0.72`) with a bigram bonus and `confidence`, Indonesian stemmer/stopwords, `SECTION_SYNONYMS`, sentence extraction, content validation (`issues`, `sections`).
- `server/metrics.mjs` — counters and a bounded latency window behind `/api/metrics`.
- `public/js/main.js` — wires everything; `els.root` is the chat panel, `els.log` the message log.
- `public/js/character.js` — GLB load, bone map, procedural idle, gaze, gestures, lip-sync application, emotes.
- `public/js/lipsync.js` — `buildTimeline()` + `LipSync` spring player. All times are in **seconds**.
- `public/js/directives.js` — streaming `[[kind:value]]` parser that survives split chunks.
- `public/js/segmenter.js` — sentence splitter for TTS: decimals, emails, and abbreviations do not end a sentence.
- `public/js/preferences.js` — reduced-motion detection, scroll behaviour, live-region trimming.

## Gotchas

- **HTML is never cached.** The import map is inline, so `index.html` is served with a fresh `__CSP_NONCE__` replacement and `cache-control: no-store`. Adding an ETag to HTML would let a 304 pair a cached body with a new nonce and break the page.
- **Document `tags` belong to the first chunk only.** Repeating the whole tag list on every chunk lets a short unrelated section outrank the chunk that explains the topic.
- **`resolveQuery` changes retrieval only.** The model still gets the visitor's exact sentence; don't rewrite the user message.
- **Grounding is checked per sentence while streaming.** A blocked sentence triggers a `replace` event; the client must reset its directive parser and stop queued speech.
- **`verifyGrounding` ignores single digits.** Two-or-more-digit numbers must appear in the retrieved context (dots/commas removed before comparing).
- **TTS uses seconds and complete sentences.** `SentenceSplitter` releases a sentence only after its boundary; `flush()` returns the tail.

- **Lipsync units are seconds.** Mixing ms and seconds makes the mouth silently freeze at 0. There is a test that catches it; keep it.
- `buildTimeline` must set `charTimes` for every character index (forward fill), because `onboundary` reports arbitrary indices.
- The local brain must never invent figures. Any new answer path must either quote a sentence from `content/` or refuse.
- Directives are emitted by both the local brain and the LLM; `sanitizeDirectives` in `server/brain.mjs` is the single source of truth for the allowed vocabulary.
- Layout breakpoints: 1100px switches to the mobile sheet layout, 1024px adjusts grids, 640px collapses columns. `stage.js` uses `window.innerWidth < 1100` for the camera preset — keep those two numbers in sync.
- The character sits at `x = -0.58` world units so he does not collide with the chat panel; the camera targets `(0, 1.0, 0)` so he reads left of centre.
- `?debug=1` shows a HUD with bones, morphs, mouth opening and peak. Use it before assuming the rig is broken.
- `tokenize()` normalises (suffix + Indonesian prefix) **before** the stopword filter, so "timnya" and "menghubungi" land on "tim" and "hubungi". Reversing that order silently breaks contact/team questions.
- `MAX_AIM` in `character.js` caps how far a limb may rotate from its rest direction. The Ready Player Me outfit collapses into a flat sheet past ~105°, so keep the clamp when authoring gestures.
- The avatar's jacket geometry has a flap that reads oddly between the legs. It is baked into `public/models/raka.glb` (not a rig bug); hiding it would require editing the mesh.

## Testing notes

Tests use `node:test` only. `tests/http.test.mjs` spawns the real server on a random port. `tests/brain.test.mjs` exercises the deterministic provider, so it never needs network or keys.

## Style

- Indonesian UI copy, sentence case, no exclamation marks except the greeting.
- Comments only where the reason is non-obvious (units, ordering, deliberate trade-offs).
