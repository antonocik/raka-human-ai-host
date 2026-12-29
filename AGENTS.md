# AGENTS.md

Repository knowledge for future agent sessions. Read this before editing.

## What this project is

A single-page marketing site for a fictional design studio (Sagara Studio) with a 3D human agent ("Raka") embedded in the hero. The agent streams answers over SSE, speaks with lip-sync, and drives page actions through inline directives.

## Commands

```bash
npm start                 # dev server on :12000 (PORT env overrides)
npm test                  # node --test tests/*.test.mjs — 101 tests, no deps
npm run knowledge         # regenerate public/data/knowledge.json from content/
npm run build             # static site into dist/ (gitignored)
npm run preview           # serve dist/ at /raka-human-ai-host/ on :12000
node --check server/brain.mjs
node --input-type=module --check < public/js/main.js   # browser ESM syntax check
```

There is no bundler and no runtime dependency. `public/vendor/three/` holds three.js r180 as ESM, imported through the import map in `public/index.html`.

## Architecture map

- `server/index.mjs` — HTTP + SSE, static serving (ETag, gzip/brotli, CSP nonce), rate limit, metrics, path safety. Streams `meta` → `delta`* → `stats` → `done`, or `grounding` → `replace` when the model invents a figure.
- `server/brain.mjs` — persona, guardrail, `localAnswer` (deterministic answer composer), `resolveQuery` (follow-up carry-over), `createDirectiveSanitizer` (chunk-safe), `verifyGrounding`, `overviewAnswer` for section-level questions.
- `server/retrieval.mjs` — BM25 (`K1 = 1.35`, `B = 0.72`) with a bigram bonus and `confidence`, Indonesian stemmer/stopwords, `SECTION_SYNONYMS`, sentence extraction, content validation (`issues`, `sections`).
- `server/metrics.mjs` — counters and a bounded latency window behind `/api/metrics`.
- `server/base-path.mjs` — `normalizeBase`/`stripBase` so the preview server can serve `dist/` under `/raka-human-ai-host/`.
- `public/js/core/retrieval-core.mjs` — the browser-safe half of retrieval: tokenizer, chunk builder, BM25, validation. Imported by the server **and** by `kb.js`.
- `public/js/core/brain-core.mjs` — browser-safe brain: persona, guard, directives, `resolveQuery`, `verifyGrounding`, `localAnswer`. `server/brain.mjs` re-exports it and only adds the provider streams.
- `public/js/kb.js` — fetches `data/knowledge.json` and rebuilds the index with the core.
- `public/js/local-brain.js` — in-page brain with the same event contract as SSE; used on GitHub Pages.
- `public/js/transport.js` — `readSse`, server transport, probe, and fallback to the local brain.
- `public/js/links.js` — `?ask=` parsing and share URLs.
- `scripts/knowledge.mjs`, `scripts/build-knowledge.mjs`, `scripts/build.mjs` — static bundle and `dist/` builder.
- `public/sw.js` + `public/manifest.webmanifest` — offline app shell.

## Hosting

GitHub Pages serves `dist/` from `https://antonocik.github.io/raka-human-ai-host/`. There is no `/api` there, so `transport.js` probes once, gets a 404, and uses the local brain. All asset URLs are relative; do not reintroduce `/css/...`-style paths.
- `public/js/main.js` — wires everything; `els.root` is the chat panel, `els.log` the message log.
- `public/js/character.js` — GLB load, bone map, procedural idle, gaze, gestures, lip-sync application, emotes.
- `public/js/lipsync.js` — `buildTimeline()` + `LipSync` spring player. All times are in **seconds**.
- `public/js/directives.js` — streaming `[[kind:value]]` parser that survives split chunks.
- `public/js/segmenter.js` — sentence splitter for TTS: decimals, emails, and abbreviations do not end a sentence.
- `public/js/preferences.js` — reduced-motion detection, scroll behaviour, live-region trimming.

## Gotchas

- **`public/data/knowledge.json` is generated.** Run `npm run knowledge` after editing `content/`. A test fails when the committed bundle is stale, and the build writes a fresh copy into `dist/`.
- **Every asset path is relative.** Pages serves the app from a subpath; `/models/raka.glb` would 404. `tests/paths.test.mjs` enforces this.
- **`shared/` does not exist any more.** Browser-safe code lives in `public/js/core/` so the same file can be served and imported by Node.
- **Bump the service worker cache name** (`raka-shell-v1`) and add new files to `PRECACHE` whenever the shell changes; `tests/pwa.test.mjs` verifies every listed file exists.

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
- **The avatar's moustache is hidden in `config.character.hide`.** `hide: ['Wolf3D_Beard']` removes the facial hair without touching the GLB; add node names there before editing meshes by hand.
- **The avatar's hair colour lives inside the hat texture.** Hair is not its own mesh — it ships in the `Wolf3D_Headwear` asset, so the hat and hair share one node and one base-colour texture (`headwear-cowboy-05-D`). The committed model has those pixels remapped to dark brown; the hat itself is untouched.
- **`connect-src` must allow `blob:`.** GLTFLoader pulls embedded textures through `fetch(blob:)`; without it the avatar still loads but every material renders as untextured white clay, which is what the site looked like before the header was fixed.
- **`/models/` is not immutable-cached.** The model changes without a new URL, so the server sends `no-cache` and the worker precaches with `cache: 'reload'`. If a model edit still does not show up, bump `?v=` in `config.character.model`, `index.html`, and `PRECACHE` together.

## Testing notes

Tests use `node:test` only. `tests/http.test.mjs` spawns the real server on a random port. `tests/brain.test.mjs` exercises the deterministic provider, so it never needs network or keys.

## Style

- Indonesian UI copy, sentence case, no exclamation marks except the greeting.
- Comments only where the reason is non-obvious (units, ordering, deliberate trade-offs).
