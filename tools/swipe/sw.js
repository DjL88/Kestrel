// Offline shell: caches the app's own files so it opens without a network. Needs HTTPS or localhost to register.
const VERSION = '1.2.0';
const CACHE = `inflight-swipe-${VERSION}`;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'lib/version.js', 'lib/rng.js', 'lib/hash.js', 'lib/colour.js', 'lib/queue.js', 'lib/exif.js', 'lib/records.js', 'lib/store.js', 'lib/exchange.js', 'lib/plan.js', 'lib/prepare.js', 'lib/cards.js', 'lib/pack.js', 'lib/draw.js', 'lib/order.js'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // never reaches out to anyone else
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
