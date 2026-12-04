// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { cachesToDelete, mayOfferUpdate, routeFor, shellCacheName } from '../src/sw/logic.ts';

const scope = 'https://user.github.io/simulacrum/';
const pre = new Set(['index.html', 'assets/index-1.js', 'example/assets/tono.ogg']);
const req = (path: string, method = 'GET', mode = 'cors') => ({ url: scope + path, method, mode });

describe('service worker', () => {
  it('routes navigations (with their query), precached files and the rest', () => {
    expect(routeFor(req('?scene=s1&device=dev-phone', 'GET', 'navigate'), scope, pre)).toBe('navigation');
    expect(routeFor(req('assets/index-1.js'), scope, pre)).toBe('shell');
    expect(routeFor(req('example/assets/tono.ogg'), scope, pre)).toBe('shell');
    expect(routeFor(req('example/assets/tono.ogg?x=1'), scope, pre)).toBe('shell');
    expect(routeFor(req('other.json'), scope, pre)).toBe('network');
    expect(routeFor(req('fonts/inter/Inter.ttf'), scope, new Set([...pre, 'fonts/inter/Inter.ttf']))).toBe('font');
    // The ProRes encoder is kept the first time it is used, like the fonts.
    expect(routeFor(req('ffmpeg/ffmpeg-core.wasm'), scope, pre)).toBe('font');
  });

  it('ignores other origins, other paths on the same origin and non-GET requests', () => {
    expect(routeFor({ url: 'https://example.com/x.js', method: 'GET', mode: 'cors' }, scope, pre)).toBe('ignore');
    expect(routeFor({ url: 'https://user.github.io/scaena/x.js', method: 'GET', mode: 'cors' }, scope, pre)).toBe('ignore');
    expect(routeFor(req('assets/index-1.js', 'POST'), scope, pre)).toBe('ignore');
  });

  it('cleanup only removes our own old caches', () => {
    const existing = [shellCacheName('a'), shellCacheName('b'), 'scaena-shell-x', 'other'];
    expect(cachesToDelete(existing, [shellCacheName('b')])).toEqual([shellCacheName('a')]);
  });

  it('a new version is offered only with the scene clock stopped', () => {
    expect(mayOfferUpdate(true, false)).toBe(true);
    expect(mayOfferUpdate(true, true)).toBe(false);
    expect(mayOfferUpdate(false, false)).toBe(false);
  });
});
