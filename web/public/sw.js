const APP_CACHE = 'mapfish-app-v9';
const TILE_CACHE = 'mapfish-tiles-v1';

const TILE_HOSTS = [
  'server.arcgisonline.com',
  'tile.openstreetmap.org',
  'a.tile.opentopomap.org',
  'b.tile.opentopomap.org',
  'c.tile.opentopomap.org',
  'tiles.openfreemap.org'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) =>
      cache.addAll([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icon.svg',
        '/maps/vileyka.png?v=7',
        '/maps/vileyka-contours.json?v=7',
        '/maps/chizhovka.png?v=1',
        '/maps/chizhovka-contours.json?v=1'
      ])
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cache-first for map tiles so saved lakes load offline immediately.
  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response.ok || response.type === 'opaque') {
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline tile' });
        }
      })
    );
    return;
  }

  // Never intercept Nominatim search API with stale cache.
  if (url.hostname.includes('nominatim.openstreetmap.org')) {
    return;
  }

  // Network-first for local app shell assets so updates apply immediately, falling back to cache offline.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        try {
          const res = await fetch(request);
          if (res.ok) cache.put(request, res.clone());
          return res;
        } catch {
          return (await cache.match(request)) || (await caches.match('/index.html'));
        }
      })
    );
  }
});
