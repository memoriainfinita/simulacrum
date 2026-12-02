// SPDX-License-Identifier: GPL-3.0-or-later
// Service worker: the app and the example's media offline, and updates that
// wait until someone accepts them (never in the middle of a take).
import { cachesToDelete, FONT_CACHE, routeFor, shellCacheName } from './logic.ts';

declare const self: ServiceWorkerGlobalScope;
// Filled in at build time by build/sw-plugin.ts.
declare const __PRECACHE__: string[];
declare const __VERSION__: string;

const SHELL = shellCacheName(__VERSION__);
const precache = new Set(__PRECACHE__);
const scopeUrl = (path: string) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      // 'reload' skips the HTTP cache so index.html and its assets come from the same build.
      cache.addAll([...precache].map((path) => new Request(scopeUrl(path), { cache: 'reload' }))),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(cachesToDelete(names, [SHELL, FONT_CACHE]).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'skip-waiting') void self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const route = routeFor(event.request, self.registration.scope, precache);
  if (route === 'ignore') return;
  event.respondWith(respond(event.request, route));
});

async function respond(request: Request, route: string): Promise<Response> {
  // The shell is cached by exact URL. Vary is ignored so a module request with another Origin still hits.
  // Any navigation (with its ?scene=&device= query) gets the one index.html.
  if (route === 'navigation') return (await caches.match(scopeUrl('index.html'), { cacheName: SHELL, ignoreVary: true })) ?? fetch(request);
  if (route === 'shell') return (await caches.match(request, { cacheName: SHELL, ignoreVary: true, ignoreSearch: true })) ?? fetch(request);
  if (route === 'font') return font(request);
  return fetch(request);
}

/** A font from the cache, or from the network and then kept: once used, it works without the network. */
async function font(request: Request): Promise<Response> {
  const cache = await caches.open(FONT_CACHE);
  const hit = await cache.match(request, { ignoreVary: true, ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.status === 200) await cache.put(request, response.clone()).catch(() => {});
  return response;
}
