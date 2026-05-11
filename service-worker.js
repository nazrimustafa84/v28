/* ══════════════════════════════════════════════════════
   Protocol 90 — Service Worker
   Strategy: Network-first with safe shell fallback
   Version:  p90-sw-v1
   
   Philosophy:
   - Stability over aggressive caching
   - Never serve stale gamification/XP/streak state
   - App shell cached for reliable offline launch
   - All dynamic data always fetched from network
   - Safe update mechanism with skipWaiting
══════════════════════════════════════════════════════ */

const SW_VERSION = 'p90-sw-v1';
const SHELL_CACHE = 'p90-shell-v1';

/* ─── Assets safe to cache (static shell only) ─── */
const SHELL_ASSETS = [
  './',
  './index.html'
];

/* ─── Origins whose responses should NEVER be cached ─── */
const NEVER_CACHE_ORIGINS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

/* ─── Install: cache the app shell ─── */
self.addEventListener('install', event => {
  // Skip waiting immediately so new SW activates without delay
  self.skipWaiting();

  event.waitUntil(
    caches.open(SHELL_CACHE).then(cache => {
      return cache.addAll(SHELL_ASSETS).catch(() => {
        // Non-fatal: shell pre-cache failure should not block SW install
      });
    })
  );
});

/* ─── Activate: clean up old caches ─── */
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys
          .filter(key => key !== SHELL_CACHE)
          .map(key => caches.delete(key))
      );
    }).then(() => {
      // Claim all clients immediately — no stale SW serving pages
      return self.clients.claim();
    })
  );
});

/* ─── Fetch: network-first strategy ─── */
self.addEventListener('fetch', event => {
  const req = event.request;

  // Only handle GET requests
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Skip non-http(s) requests (chrome-extension, blob, etc.)
  if (!url.protocol.startsWith('http')) return;

  // Skip cross-origin requests to font/analytics services — let browser handle natively
  if (NEVER_CACHE_ORIGINS.some(origin => url.hostname.includes(origin))) return;

  // Skip POST-masquerading GETs and any blob/data URLs
  if (url.href.startsWith('blob:') || url.href.startsWith('data:')) return;

  event.respondWith(networkFirstWithShellFallback(req));
});

/* ─── Network-first with shell fallback ─── */
async function networkFirstWithShellFallback(req) {
  try {
    // Always try network first — ensures fresh data/state
    const networkResponse = await fetch(req);

    // Only cache successful same-origin HTML (the app shell)
    if (
      networkResponse.ok &&
      networkResponse.type === 'basic' &&
      req.destination === 'document'
    ) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(req, networkResponse.clone()).catch(() => {});
    }

    return networkResponse;
  } catch {
    // Network failed — try cache as fallback
    const cached = await caches.match(req);
    if (cached) return cached;

    // Last resort: return cached shell for navigation requests
    if (req.destination === 'document' || req.mode === 'navigate') {
      const shellFallback = await caches.match('./') || await caches.match('./index.html');
      if (shellFallback) return shellFallback;
    }

    // No fallback available — let the browser handle the failure naturally
    return new Response('Offline — Please reconnect to continue.', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain' }
    });
  }
}

/* ─── Message handler: support manual update trigger from app ─── */
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'GET_VERSION') {
    event.ports[0]?.postMessage({ version: SW_VERSION });
  }
});
