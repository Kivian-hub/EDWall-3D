const CACHE_NAME = '3d-portal-shell-edwall-v9';
const SHELL_URLS = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_URLS.filter(path=>path!=='/')).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('3d-portal-shell-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Cross-origin requests are a JS-policy boundary (network-runtime.js): the
  // service worker must not silently replace approved internet/LAN responses
  // with Response.error(). Let the browser network stack handle them.
  if (url.origin !== self.location.origin) return;
  if (req.method !== 'GET') return;
  // Every pinned report read must reach the current snapshot access policy.
  if (url.pathname.startsWith('/r/') || url.pathname.startsWith('/api/')) return;
  if (!SHELL_URLS.includes(url.pathname) && !url.pathname.startsWith('/assets/')) return;

  // Never cache huge streaming IFC/mesh files inside SW CacheStorage (IndexedDB handles meshes with LRU budget)
  if (url.pathname.endsWith('/file') || url.pathname.endsWith('/mesh') || url.pathname.endsWith('.ifc')) {
    return;
  }

  // Immutable hashed Vite assets: cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(cache => cache.match(req)).then((cached) => cached || fetch(req, { redirect: 'error' }).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return resp;
      }))
    );
    return;
  }

  // Network-first for the application shell, fallback to cached shell
  event.respondWith(
    fetch(req, { redirect: 'error' })
      .then((resp) => {
        if (resp.ok && SHELL_URLS.includes(url.pathname) && !/no-store/i.test(resp.headers.get('cache-control')||'')) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.open(CACHE_NAME).then(cache => cache.match(req)))
  );
});
