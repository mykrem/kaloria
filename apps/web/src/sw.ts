/// <reference lib="webworker" />
/**
 * Service worker (Workbox, injectManifest):
 * - az app shell előre gyorsítótárazva (offline indul),
 * - a navigációk az index.html-re esnek vissza (SPA), az /api kivételével,
 * - a napló/étel GET-kérések NetworkFirst stratégiával: offline a legutóbbi válasz látszik,
 * - Background Sync: jelez az ablakoknak, hogy küldjék el az offline sort (outbox),
 * - frissítés csak a felhasználó jóváhagyására (SKIP_WAITING üzenet).
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { clientsClaim } from 'workbox-core';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: (string | { url: string; revision: string | null })[];
};

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();

registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }));

export const API_CACHE = 'kaloria-api';
const CACHEABLE =
  /^\/api\/(auth\/me|log|log\/recent|favorites|meals|goals|body|foods\/[^/]+|foods\/search|recipes(\/[^/]+)?|stats\/.*|ai\/status)$/;
registerRoute(
  ({ url, request, sameOrigin }) => sameOrigin && request.method === 'GET' && CACHEABLE.test(url.pathname),
  new NetworkFirst({
    cacheName: API_CACHE,
    networkTimeoutSeconds: 5,
    plugins: [new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 30 * 24 * 3600 })],
  }),
);

// Open Food Facts termékképek
registerRoute(
  ({ url }) => url.hostname.endsWith('openfoodfacts.org') && url.pathname.startsWith('/images/'),
  new CacheFirst({
    cacheName: 'kaloria-off-img',
    plugins: [new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 30 * 24 * 3600 })],
  }),
);

self.addEventListener('message', (e) => {
  const t = (e.data as { type?: string } | null)?.type;
  if (t === 'SKIP_WAITING') void self.skipWaiting();
  // kijelentkezéskor a felhasználói adatok törlése a gyorsítótárból
  if (t === 'CLEAR_USER_CACHE') e.waitUntil(caches.delete(API_CACHE));
});

self.addEventListener('sync', (e) => {
  const ev = e as Event & { tag: string; waitUntil: (p: Promise<unknown>) => void };
  if (ev.tag !== 'kaloria-outbox') return;
  ev.waitUntil(
    self.clients
      .matchAll({ type: 'window' })
      .then((cs) => cs.forEach((c) => c.postMessage({ type: 'kaloria-sync' }))),
  );
});
