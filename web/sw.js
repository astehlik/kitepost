// Template: vite.config.ts fills in the build id and the files of the build as dist/sw.js.
const BUILD = '__BUILD__';
const PRECACHE = __PRECACHE__;
const CACHE = `kitepost-${BUILD}`;
const scope = self.registration.scope;
const local = path => new URL(path, scope).href;

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(cache => cache.addAll(PRECACHE.map(local)))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('kitepost-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: CACHE });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

async function networkFirst(request, fallback) {
  try {
    const response = await fetch(request);
    if (response.ok && !fallback) await (await caches.open(CACHE)).put(request, response.clone());
    return response;
  } catch (e) {
    const cached = await caches.match(fallback ?? request, { cacheName: CACHE });
    if (cached) return cached;
    throw e;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const path = request.url.slice(scope.length).split(/[?#]/)[0];
  // The index.html of this build, which matches the assets in its cache.
  if (request.mode === 'navigate') event.respondWith(networkFirst(request, local('index.html')));
  else if (path === 'config.json') event.respondWith(networkFirst(request));
  else if (path.startsWith('assets/')) event.respondWith(cacheFirst(request));
});
