// HomeAsset service worker
// - App shell (/, /static/*) and photo thumbnails: served from cache, refreshed in the background
// - API calls: always network (never cached, so data is never stale)
const CACHE = 'homeasset-v3';
const SHELL = [
  '/',
  '/static/css/style.css?v=3',
  '/static/js/app.js?v=3',
  '/static/js/views.js?v=3',
  '/static/img/logo.png',
  '/static/img/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/documents/')) return;

  // Page loads: network first so a new version shows up right away; cache if offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Only cache our own page (not e.g. a Cloudflare Access sign-in redirect)
          if (res.ok && res.type === 'basic' && new URL(res.url).origin === location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Static files and thumbnails: cache first, update in background
  if (url.pathname.startsWith('/static/') || url.pathname.startsWith('/uploads/thumbs/')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req)
          .then((res) => { if (res.ok && res.type === 'basic') cache.put(req, res.clone()); return res; })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});
