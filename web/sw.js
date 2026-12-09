// Template: vite.config.ts fills in the build id, the files of the build and their hashes as dist/sw.js.
const BUILD = '__BUILD__';
const PRECACHE = __PRECACHE__;
const HASHES = __HASHES__;
const CACHE = `postmaennche-${BUILD}`;
const scope = self.registration.scope;
const local = path => new URL(path, scope).href;

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(cache =>
        Promise.all(
          PRECACHE.map(async path => {
            const response = await fetch(local(path), { integrity: HASHES[path] ?? '' });
            if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
            await cache.put(local(path), response);
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (/^(postmaennche|kitepost)-/.test(key) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

// A file that differs from the build fails here like in the page and is not cached.
async function cacheFirst(request, path) {
  const cached = await caches.match(request, { cacheName: CACHE });
  if (cached) return cached;
  // Opaque responses (no-cors, e.g. images) cannot be checked.
  const response = await fetch(request, request.mode === 'no-cors' ? {} : { integrity: HASHES[path] ?? '' });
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
  // The page asks with no-store to see what the server delivers, e.g. after a failed integrity check.
  if (request.method !== 'GET' || request.cache === 'no-store' || !request.url.startsWith(scope)) return;
  const path = request.url.slice(scope.length).split(/[?#]/)[0];
  // The webxdc apps run in sandboxed frames with their own CSP from the server.
  if (path.startsWith('webxdc/')) return;
  // The index.html of this build, which matches the assets in its cache.
  if (request.mode === 'navigate') event.respondWith(networkFirst(request, local('index.html')));
  else if (path === 'config.json') event.respondWith(networkFirst(request));
  else if (path.startsWith('assets/')) event.respondWith(cacheFirst(request, path));
});
