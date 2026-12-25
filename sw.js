// Universal AI Laboratory service worker — offline after first load.
// App shell is cache-first; CDN runtime assets (Three.js, MediaPipe) are
// runtime-cached on first successful fetch, then served from cache offline.
const VERSION = 'ual-v6-2026-12-25';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;

const SHELL = [
  './',
  './index.html',
  './companion.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './src/styles.css',
  './src/app.js',
  './src/ui.js',
  './src/firebase.js',
  './src/firebase-config.js',
  './src/engine.js',
  './src/bench.js',
  './src/bench3d.js',
  './src/gestures.js',
  './src/parser.js',
  './src/copilot.js',
  './src/handtracking.js',
  './src/signaling.js',
  './src/fusion.js',
  './src/qr.js',
  './src/teacher.js',
  './src/voice.js',
  './src/pointer.js',
  './src/handcontrol.js',
  './src/report.js',
  './src/assets-manifest.js',
  './examples/ups-lite-ethanoic.json',
];

const RUNTIME_HOSTS = ['cdn.jsdelivr.net', 'storage.googleapis.com', 'www.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // Per-file adds: a missing optional asset (e.g. a PNG icon on an
      // origin that only received text files) must never fail SW install.
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  if (RUNTIME_HOSTS.includes(url.hostname)) {
    // Runtime assets: cache-first, populate on first load (~18 MB total).
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok || response.type === 'opaque') cache.put(event.request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (url.origin === self.location.origin && url.pathname.includes('/vendor/')) {
    // Packaged/Pages vendor runtime (MediaPipe + Three): cache-first so an
    // installed PWA keeps working offline after first load. Opportunistic
    // only — vendor files are never in the install shell list, so origins
    // without them (plain Pages) install cleanly.
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response.ok) cache.put(event.request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached ?? fetch(event.request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })),
    );
  }
});
