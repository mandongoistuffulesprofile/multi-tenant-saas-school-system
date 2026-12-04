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
 * A navigation that cannot be served from the network or the cached shell falls
 * back to /offline.html, a self-contained page that explains the situation.
 * Before this, a cold start with no connection and no cached shell showed the
 * browser's bare 503 body.
 *
 * Updates are explicit: install does not skipWaiting. The page offers a
 * controlled reload, so a deployment cannot swap chunks under an open form.
 */

const BUILD_REVISION = '__BUILD_REVISION__';
// The post-build step rewrites every occurrence of the revision token, so
// comparing against the literal would become "hash === hash" in the deployed
// file and keep the development path forever. The sentinel is assembled at
// runtime, so the injected file no longer contains it as a literal.
const IS_UNBUILT = BUILD_REVISION === ['__BUILD', 'REVISION__'].join('_');
const BUILD_REVISION_LOCAL = IS_UNBUILT ? 'dev-local' : BUILD_REVISION;
// A bare identifier that only exists after the build rewrites this file would
// throw a ReferenceError in dev and leave the worker unregistered, so the
// reference is guarded. Exactly one occurrence of the token may exist: the
// post-build step replaces the whole expression with the hashed bundle list.
const PRECACHE_ASSETS = (() => {
  try {
    return __PRECACHE_ASSETS__;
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
  // The last-resort navigation fallback. Precached with the shell so it is
  // available even when nothing else is.
  '/offline.html',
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

// What a navigation gets when neither the network nor the cached shell exists.
// The page explains the situation; only if that is missing too does the worker
// send a one-line HTML body, because a blank response tells the user nothing.
async function offlineNavigationResponse(cache) {
  const page = (await cache.match('/offline.html')) || (await caches.match('/offline.html'));
  if (page) return page;
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Offline · Shule Yetu</title>' +
      '<p>Shule Yetu cannot load without a connection, and this device has no saved copy yet. ' +
      'Reconnect and open the app again.</p>',
    {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    }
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
      (await offlineNavigationResponse(cache))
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

  // During local dev the precache placeholders are not replaced, so treat the
  // asset cache as best-effort and allow the app shell to fail open if needed.
  if (self.__TEST__ || IS_UNBUILT) {
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request).catch(async () => {
          const shell = await caches.open(SHELL_CACHE);
          return (await caches.match('/index.html')) || (await offlineNavigationResponse(shell));
        })
      );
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
