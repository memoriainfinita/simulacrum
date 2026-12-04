// SPDX-License-Identifier: GPL-3.0-or-later
// Pure parts of the service worker, kept apart so they can be unit tested.

// Every cache this app owns starts with this. Other apps on the same origin
// (github.io) share CacheStorage, so cleanup must never touch a name without it.
export const CACHE_PREFIX = 'simulacrum-';

export const shellCacheName = (version: string): string => `${CACHE_PREFIX}shell-${version}`;

/**
 * The system packs' fonts (tens of megabytes) and the ProRes encoder: not precached, kept once used.
 * Its name does not change with the version, so a new build keeps them.
 */
export const FONT_CACHE = `${CACHE_PREFIX}fonts`;

/** Files kept once used, by path from the scope: the app's fonts, and the ProRes encoder (FFmpeg in WebAssembly, about 2 MB) and its source under ffmpeg/. */
export const isFontPath = (path: string): boolean => path.startsWith('fonts/') || path.startsWith('ffmpeg/');

export function cachesToDelete(existing: readonly string[], keep: readonly string[]): string[] {
  return existing.filter((name) => name.startsWith(CACHE_PREFIX) && !keep.includes(name));
}

export type Route = 'navigation' | 'shell' | 'font' | 'network' | 'ignore';

/** Decides how the service worker answers a request. `precache` holds paths relative to the scope. */
export function routeFor(request: { url: string; method: string; mode: string }, scope: string, precache: ReadonlySet<string>): Route {
  const url = new URL(request.url);
  const base = new URL(scope);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return 'ignore';
  const path = decodeURIComponent(url.pathname.slice(base.pathname.length));
  if (request.method !== 'GET') return 'ignore';
  if (request.mode === 'navigate') return 'navigation';
  if (isFontPath(path)) return 'font';
  if (precache.has(path)) return 'shell';
  return 'network';
}

/**
 * A new version is only offered while the scene clock is stopped: reloading
 * the page in the middle of a take would break it in front of the camera.
 */
export function mayOfferUpdate(update: boolean, clockRunning: boolean): boolean {
  return update && !clockRunning;
}
