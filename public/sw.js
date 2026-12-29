// Replaced with the commit SHA at build time so every deploy gets a fresh cache.
const VERSION = '__BUILD__';
// Dev builds have no build id, so the tag is bumped by hand whenever the shell changes.
const CACHE = `raka-shell-${VERSION.startsWith('__') ? 'dev2' : VERSION}`;
const PRECACHE = [
  './',
  './index.html',
  './css/app.css',
  './favicon.svg',
  './manifest.webmanifest',
  './js/main.js',
  './js/agent.js',
  './js/character.js',
  './js/config.js',
  './js/directives.js',
  './js/kb.js',
  './js/lipsync.js',
  './js/local-brain.js',
  './js/memory.js',
  './js/preferences.js',
  './js/projects.js',
  './js/segmenter.js',
  './js/stage.js',
  './js/transport.js',
  './js/ui.js',
  './js/voice.js',
  './js/core/brain-core.mjs',
  './js/core/retrieval-core.mjs',
  './data/knowledge.json',
  './models/raka.glb?v=2',
  './vendor/three/build/three.module.js',
  './vendor/three/examples/jsm/environments/RoomEnvironment.js',
  './vendor/three/examples/jsm/loaders/GLTFLoader.js',
  './vendor/three/examples/jsm/utils/BufferGeometryUtils.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // One missing file must not block the whole install, and `reload` keeps a stale
      // HTTP-cached model from being copied into the new cache.
      Promise.allSettled(
        PRECACHE.map((path) => cache.add(new Request(new URL(path, self.location.href), { cache: 'reload' }))),
      ),
    ).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Navigations stay network-first so a new deploy (and its CSP nonce) is never stale.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html').then((hit) => hit ?? caches.match('./'))),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});
