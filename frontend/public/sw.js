/**
 * Shule Yetu service worker — storage-segregated, update-aware app shell.
 *
 * Build infrastructure (kept from the platform branch): the post-build step
 * replaces the two build tokens below, so every deployment has
 * a fresh cache name and the exact hashed bundles needed for a cold boot.
 *
 * Storage segregation:
 *   shule-shell-*  HTML entry points and the precached app shell only.
 *   shule-assets-* runtime JS/CSS/fonts/images.
 *
 * /api, /webhooks, /health and /metrics are NEVER written to CacheStorage.
 * Authenticated responses contain tenant and learner data and stay on the
 * server; offline API reads fail closed with 503. Queued writes remain in the
 * IndexedDB outbox owned by src/lib/sync.ts.
 *
 * Updates are explicit: install does not skipWaiting. The page offers a
 * controlled reload, so a deployment cannot swap chunks under an open form.
 */

const BUILD_REVISION = '__BUILD_REVISION__';
const BUILD_REVISION_LOCAL = BUILD_REVISION === '__BUILD_REVISION__' ? 'dev-local' : BUILD_REVISION;
// A bare identifier that only exists after the build rewrites this file would
// throw a ReferenceError in dev and leave the worker unregistered, so the
// reference is guarded.
const PRECACHE_ASSETS = (() => {
  try {
    return typeof __PRECACHE_ASSETS__ !== 'undefined' ? __PRECACHE_ASSETS__ : [];
  } catch {
    return [];
  }
})();

const SHELL_CACHE = `shule-shell-${BUILD_REVISION_LOCAL}`;
const ASSET_CACHE = `shule-assets-${BUILD_REVISION_LOCAL}`;
const CACHE_PREFIXES = ['shule-shell-', 'shule-assets-', 'shuleyetu-'];

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

// Build assets the worker could not cache, and a fatal shell failure. Both are
// reported to the page on activate: a precache failure used to be a console.warn
// nobody reads, so a teacher would discover the gap on the day the network died.
let precacheFailures = [];
let precacheError = null;

async function addWithRetry(cache, url) {
  try {
    await cache.add(new Request(url, { cache: 'reload' }));
  } catch {
    // One retry: a staffroom connection often drops the first attempt while the
    // app is still downloading its own chunks.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await cache.add(new Request(url, { cache: 'reload' }));
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);

      // The shell is not optional. Without the entry points a cold start has
      // nothing to boot from, so failing the install is the honest outcome: the
      // previous worker keeps serving and the browser retries on the next visit.
      try {
        await cache.addAll(STATIC_ASSETS.map((url) => new Request(url, { cache: 'reload' })));
      } catch (err) {
        precacheError = String((err && err.message) || err);
        console.error('[SW] install failed: the app shell could not be precached', err);
        throw err;
      }

      // Build assets are reported, not fatal: one missing hashed chunk must not
      // block an update, but it must not be silent either.
      for (const url of PRECACHE_ASSETS) {
        try {
          await addWithRetry(cache, url);
        } catch (err) {
          precacheFailures.push(url);
          console.error('[SW] precache failed:', url, err);
        }
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
              key !== SHELL_CACHE &&
              key !== ASSET_CACHE
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();

      // Tell open pages whether their offline copy is whole. The page surfaces
      // it; the worker never pretends a partial cache is complete.
      const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
      const status = {
        type: 'PRECACHE_STATUS',
        complete: precacheFailures.length === 0 && !precacheError,
        failed: precacheFailures.slice(0, 20),
        failedCount: precacheFailures.length,
        installError: precacheError,
      };
      for (const client of clients) {
        client.postMessage(status);
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // A page that loads after activate can ask for the status it missed.
  if (event.data && event.data.type === 'REQUEST_PRECACHE_STATUS' && event.source) {
    event.source.postMessage({
      type: 'PRECACHE_STATUS',
      complete: precacheFailures.length === 0 && !precacheError,
      failed: precacheFailures.slice(0, 20),
      failedCount: precacheFailures.length,
      installError: precacheError,
    });
  }
});

function isPrivateApi(pathname) {
  return (
    pathname.startsWith('/api') ||
    pathname.startsWith('/webhooks') ||
    pathname.startsWith('/health') ||
    pathname.startsWith('/metrics')
  );
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && !response.redirected) {
      cache.put('/index.html', response.clone());
    }
    return response;
  } catch {
    return (
      (await cache.match(request)) ||
      (await cache.match('/index.html')) ||
      (await cache.match('/')) ||
      new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
    );
  }
}

async function cacheFirstAsset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    const cache = await caches.open(ASSET_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // During local dev, precache placeholders are not replaced, so treat the
  // asset cache as best-effort and allow the app shell to fail open if needed.
  if (self.__TEST__ || BUILD_REVISION === '__BUILD_REVISION__') {
    if (request.mode === 'navigate') {
      event.respondWith(fetch(request).catch(() => caches.match('/index.html')));
      return;
    }
  }

  if (isPrivateApi(url.pathname)) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              code: 'OFFLINE',
              message: 'This information needs a connection. Changes queued on this device are safe.',
            }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
            }
          )
      )
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (['script', 'style', 'font', 'image'].includes(request.destination)) {
    event.respondWith(cacheFirstAsset(request));
    return;
  }
});

// Background Sync asks a live page to drain its IndexedDB outbox. The worker
// never posts mutations itself, so auth and CSRF stay in the page context.
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-outbox') {
    event.waitUntil(drainOutboxViaClients());
  }
});

async function drainOutboxViaClients() {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ type: 'TRIGGER_OUTBOX_DRAIN' });
  }
}
