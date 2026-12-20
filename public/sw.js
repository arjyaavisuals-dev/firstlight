/* First Light service worker. Kept deliberately light so it never slows the app down.
   - Pages: network first (with navigation preload, so the worker adds no start-up wait); the last
     page is kept for offline.
   - The build's own files in /assets/ have a hash in their name and never change, so they are kept
     and served from the cache with no network trip.
   - Everything else (live data in /api/*, map tiles, models, images, fonts, other sites, range
     requests) is left alone for the browser to handle as it did before. */
const CACHE = 'first-light-v2';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon.svg'];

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
    Promise.all([
      // Drop the older cache, which also held models and images.
      caches
        .keys()
        .then(keys => Promise.all(keys.filter(key => key.startsWith('first-light-') && key !== CACHE).map(key => caches.delete(key)))),
      self.registration.navigationPreload ? self.registration.navigationPreload.enable() : undefined,
    ]).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = (await event.preloadResponse) || (await fetch(request));
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE).then(cache => cache.put('/', copy)));
          }
          return response;
        } catch {
          return (await caches.match('/')) || Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then(
        cached =>
          cached ||
          fetch(request).then(response => {
            if (response.ok && response.type === 'basic') {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then(cache => cache.put(request, copy)));
            }
            return response;
          }),
      ),
    );
  }
});
