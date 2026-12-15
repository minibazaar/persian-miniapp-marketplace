/**
 * MiniBazaar service worker (hand-written, no dependencies).
 *
 * v4 (15 Dec 2026 audit): /api/apps/:slug/reviews is personalized
 * (helpful-vote state per session) and left the public allowlist;
 * bumping VERSION purges v3 caches that may hold it.
 * v3 (15 Dec 2026 live re-audit): purge any cached HTML/API
 * mismatch from earlier workers, cache only JSON public API
 * responses, and keep an exact public-route shell for offline use
 * instead of serving the Persian home shell for /en/search/.
 * v2 (15 Dec 2026 audit): the v1 worker cached EVERY API GET
 * URL-keyed — including /api/auth/me, wishlist and admin KPIs — so
 * private responses persisted in Cache Storage on shared devices
 * after logout. Bumping VERSION purges those v1 caches on activate.
 * Now only an allowlist of public catalog GETs is cached, and never
 * when the request carries credentials or the response says
 * no-store/private or sets a cookie.
 *
 * - Hashed assets (/assets/*) + fonts: cache-first (immutable).
 * - Non-hashed images (app-icons, screenshots, og/icon files):
 *   stale-while-revalidate, so replaced icons/screenshots reach
 *   returning users without a VERSION bump.
 * - Public API GETs: network-first, cache fallback offline.
 * - Navigations: network-first, offline fallback to cached shell;
 *   private-route navigations are never stored.
 * Mutations are never cached or replayed.
 */
const VERSION = 'minibazaar-v4';
const STATIC_CACHE = `${VERSION}-static`;
const API_CACHE = `${VERSION}-api`;
const SHELL_URLS = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-512.png'];

// Public, non-personalized API GETs that may be cached for offline
// catalog browsing. Everything else under /api/ — auth, admin, dev,
// wishlist/recent/follows (under /api/auth/), payments, audit
// orders, subscriptions, reports, recommendations, and app reviews
// (personalized helpful-vote state) — is network-only.
const PUBLIC_API = [
  /^\/api\/apps$/,
  /^\/api\/apps\/[^/]+$/,
  /^\/api\/apps\/[^/]+\/similar$/,
  /^\/api\/categories$/,
  /^\/api\/stats$/,
  /^\/api\/scam-stats$/,
  /^\/api\/trust-stats$/,
  /^\/api\/scam-warnings$/,
  /^\/api\/packages$/,
  /^\/api\/slots$/,
  /^\/api\/developers\/[^/]+$/,
  /^\/api\/compare$/,
  /^\/api\/audit-pricing$/,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

// Logout (lib/auth.tsx) asks us to drop the API cache so nothing
// account-adjacent survives on a shared device.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'mb-clear-api-cache') {
    event.waitUntil(caches.delete(API_CACHE));
  }
});

function isHashedAsset(url) {
  return url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/');
}

function isNonHashedImage(url) {
  return (
    url.pathname.startsWith('/app-icons/') ||
    url.pathname.startsWith('/screenshots/') ||
    /^\/(?:og-image|icon-\d+|apple-touch-icon|favicon[-\d]*)\.(?:png|svg|ico|jpe?g|webp)$/.test(url.pathname) ||
    /\.(?:png|jpe?g|webp)$/.test(url.pathname)
  );
}

function isCacheablePublicApi(request, url) {
  if (!PUBLIC_API.some((pattern) => pattern.test(url.pathname))) return false;
  // Credentialed requests are personalized even on public paths.
  if (
    request.headers.has('authorization') ||
    request.headers.has('x-admin-token') ||
    request.headers.has('x-telegram-init-data') ||
    request.headers.has('x-session-token')
  ) {
    return false;
  }
  return true;
}

function responseAllowsCaching(response, requireJson = false) {
  if (!response.ok) return false;
  if (requireJson && !(response.headers.get('content-type') || '').includes('json')) return false;
  const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) return false;
  if (response.headers.has('set-cookie')) return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/')) {
    // Private/personalized API: network only, never stored, and no
    // offline cache fallback that could resurrect a prior session.
    if (!isCacheablePublicApi(request, url)) return;
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (responseAllowsCaching(response, true)) {
            const copy = response.clone();
            event.waitUntil(caches.open(API_CACHE).then((cache) => cache.put(request, copy)));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }),
    );
    return;
  }

  // Page navigations: network-first. Public HTML shells are kept
  // under their exact pathname (query ignored) for offline use;
  // private/no-store routes are never stored. Offline fallback is
  // therefore the same locale/route shell, not the Persian home
  // shell for an English search URL.
  if (request.mode === 'navigate') {
    const privateRoute = /^\/(?:ar\/|en\/)?(?:signin|account|settings|admin|my-apps)(?:\/|$)/.test(url.pathname);
    event.respondWith(
      fetch(request)
        .then((response) => {
          const type = response.headers.get('content-type') || '';
          if (!privateRoute && type.includes('text/html') && responseAllowsCaching(response)) {
            const copy = response.clone();
            event.waitUntil(
              caches.open(STATIC_CACHE).then((cache) => cache.put(url.pathname, copy)),
            );
          }
          return response;
        })
        .catch(async () => {
          const exact = await caches.match(url.pathname);
          if (exact) return exact;
          const cached = await caches.match('/');
          return cached ?? Response.error();
        }),
    );
    return;
  }

  // Hashed assets/fonts: cache-first (content-addressed names).
  if (isHashedAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (responseAllowsCaching(response)) {
              const copy = response.clone();
              event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // Non-hashed images: stale-while-revalidate so updated
  // icons/screenshots propagate to returning users.
  if (isNonHashedImage(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (responseAllowsCaching(response)) {
              const copy = response.clone();
              event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)));
            }
            return response;
          })
          .catch(() => cached);
        return cached ?? network;
      }),
    );
  }
});
