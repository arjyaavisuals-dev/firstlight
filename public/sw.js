/* First Light service worker.
   - Pages: network first, so a visit always gets the newest build; the last page is kept for offline.
   - Our own static files (scripts, styles, images, fonts, models): shown from the cache at once and
     refreshed in the background.
   - Live data (/api/*), other sites (map tiles, fonts, feeds) and range requests are never touched,
     so every layer stays live. */
const CACHE = 'first-light-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon.svg'];
const STATIC = /^\/(assets|fonts|models|icons)\/|\.(?:js|css|jpe?g|png|svg|webp|woff2?|glb|gltf)$/;

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('first-light-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/').then(cached => cached || Response.error())),
    );
    return;
  }

  if (STATIC.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then(cache =>
        cache.match(request).then(cached => {
          const fresh = fetch(request)
            .then(response => {
              if (response.ok && response.type === 'basic') cache.put(request, response.clone());
              return response;
            })
            .catch(() => cached || Response.error());
          return cached || fresh;
        }),
      ),
    );
  }
});
