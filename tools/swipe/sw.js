// Offline shell: caches the app's own files so it opens without a network. Needs HTTPS or localhost to register.
// Behind a sign-in (for example the private /V2Proto/swipe/ path) the server answers an expired session with its sign-in
// page. That page must NEVER be cached as if it were one of our files, so every file is checked before it is stored.
const VERSION = '1.3.0';
const CACHE = `inflight-swipe-${VERSION}`;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'lib/version.js', 'lib/rng.js', 'lib/hash.js', 'lib/colour.js', 'lib/queue.js', 'lib/exif.js', 'lib/records.js', 'lib/store.js', 'lib/exchange.js', 'lib/plan.js', 'lib/prepare.js', 'lib/cards.js', 'lib/pack.js', 'lib/draw.js', 'lib/order.js'];
const EXPECT = { js: /javascript/, css: /css/, webmanifest: /json/, png: /image\/png/ };

// Is this response really the file we asked for? Not a redirect, not the sign-in page, and the right kind of file.
function genuine(path, response) {
  if (!response.ok || response.redirected) return false;
  const type = (response.headers.get('content-type') || '').toLowerCase();
  const ext = path.split('.').pop();
  if (EXPECT[ext]) return EXPECT[ext].test(type);
  return /html/.test(type); // './' and index.html: the caller also checks the page's own title
}
const isOurPage = (text) => text.includes('<title>InFlight Swipe</title>');

async function install() {
  const cache = await caches.open(CACHE);
  for (const f of FILES) {
    const res = await fetch(f, { cache: 'reload', credentials: 'same-origin' });
    if (!genuine(f, res)) throw new Error(`not our file: ${f}`);
    if (/html/.test(res.headers.get('content-type') || '') && !isOurPage(await res.clone().text())) throw new Error(`not our page: ${f}`);
    await cache.put(f, res);
  }
}

self.addEventListener('install', (e) => { e.waitUntil(install().then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // never reaches out to anyone else
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request))); // nothing new is ever added here, so a sign-in page cannot be stored
});
