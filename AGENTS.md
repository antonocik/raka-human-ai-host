# AGENTS.md

Repository knowledge for future agent sessions. Read this before editing.

## What this project is

A single-page marketing site for a fictional design studio (Sagara Studio) with a 3D robot host ("Raka") embedded in the hero. The agent streams answers over SSE, speaks with lip-sync, and drives page actions through inline directives.

The robot is built from three.js primitives at runtime (`public/js/character.js`). There is no model file: no GLB, no loader, nothing to download before the first frame.

## Commands

```bash
npm start                 # dev server on :12000 (PORT env overrides)
npm test                  # node --test tests/*.test.mjs — 105 tests, no deps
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
- `public/js/character.js` — builds the robot from primitives (20 bones), procedural idle, gaze, gestures, lip-sync application, emotes.
- `public/js/lipsync.js` — `buildTimeline()` + `LipSync` spring player. All times are in **seconds**.
- `public/js/directives.js` — streaming `[[kind:value]]` parser that survives split chunks.
- `public/js/segmenter.js` — sentence splitter for TTS: decimals, emails, and abbreviations do not end a sentence.
- `public/js/preferences.js` — reduced-motion detection, scroll behaviour, live-region trimming.

## Gotchas

- **`public/data/knowledge.json` is generated.** Run `npm run knowledge` after editing `content/`. A test fails when the committed bundle is stale, and the build writes a fresh copy into `dist/`.
- **Every asset path is relative.** Pages serves the app from a subpath; `/js/main.js` would 404. `tests/paths.test.mjs` enforces this.
- **`shared/` does not exist any more.** Browser-safe code lives in `public/js/core/` so the same file can be served and imported by Node.
- **Bump the service worker cache name** (`raka-shell-dev3`) and add new files to `PRECACHE` whenever the shell changes; `tests/pwa.test.mjs` verifies every listed file exists.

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
- The stage paints above the page and the chat dock (`#stage-wrap` z-index 31 against `.chat` 30 and `main` 10) so the robot reads as foreground and is never sliced by the card or by the sections scrolling past him. The canvas is `pointer-events: none` because it overlaps the dock: the "tap the robot" easter egg goes through `character.pick(x, y)`, a raycast from a document click listener.
- The copy column is `width: min(58%, 54vw)` (`min(62%, 54vw)` under 1280px, where the grids also drop to two columns) so it never runs under the 46vw stage; at a flat 58% the two overlapped by 4vw and the robot vanished behind the cards. `stage.freeBand()` converts the dock's left edge into world units and `layout()` centres the robot in that band, shrinking him (down to 0.7x) when the band is narrower than his shoulders; any leftover overrun spills over the dock's edge rather than off the canvas. He is 1.42 m tall with the camera targeting `(0, 0.78, 0)`. `layout()` runs from `build()` and on every resize; narrow screens pass `null` and centre him in the whole band.
- Each camera preset carries `fitHalfWidth` and `fitHalfHeight`. `setFraming()` backs the camera off until both fit, because a tall stage (46vw of a 1440x900 window) is too narrow for the robot's arms, and a short one leaves him filling the viewport.
- The chat dock is opaque on purpose: the robot stands directly behind it and a translucent panel let his white shell wash out the transcript. `.chat__log` needs `min-height: 0` so the log shrinks instead of pushing `.chat__note` past the panel's `overflow: hidden`.
- The `@media (max-width: 1100px)` block closes before `@media (max-width: 520px)`. Everything after it (`.sr-only`, `.skip-link`, focus rings) used to be trapped inside that query, which only showed on narrow screens; keep the brace balance in mind when editing the tail of `app.css`.
- `?debug=1` shows a HUD with joint count, mouth opening and peak. Use it before assuming the rig is broken.
- `tokenize()` normalises (suffix + Indonesian prefix) **before** the stopword filter, so "timnya" and "menghubungi" land on "tim" and "hubungi". Reversing that order silently breaks contact/team questions.
- `MAX_AIM` in `character.js` caps how far a limb may rotate from its rest direction, which keeps a hand from swinging through the torso. Author gestures inside that clamp.
- **Lamps are black bodies with an emissive colour.** The stage key light is bright enough that a lit colour renders white, so `glow`/`pupil`/`accent`/`mouth` use `color: 0x000000` plus `emissive`; brightness is `emissiveIntensity`, never `color`.
- **`slab()` is the rounded box.** three.js ships no rounded-box geometry, so every shell plate is an `ExtrudeGeometry` with a bevel and `curveSegments: 16`. Lower it and the silhouette shows facets.
- **Joints are the API.** `this.bones` holds the 20 named nodes; `rotate()` and `aimBone()` address them by name, so keep the names when reshaping the body. `this.parts` holds eyes, pupils, mouth and antenna for animation.
- **The gaze moves the pupils, not the eyes.** `parts.pupils` is a group inside `parts.eyes`; offsetting it keeps the eye plates fixed in the visor.
- **`public/vendor/three/` holds only `three.module.js` and `RoomEnvironment.js`.** The robot needs no loader; do not re-add `GLTFLoader` without a model that needs it.

## Testing notes

Tests use `node:test` only. `tests/http.test.mjs` spawns the real server on a random port. `tests/brain.test.mjs` exercises the deterministic provider, so it never needs network or keys.

## Style

- Indonesian UI copy, sentence case, no exclamation marks except the greeting.
- Comments only where the reason is non-obvious (units, ordering, deliberate trade-offs).
