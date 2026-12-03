// SPDX-License-Identifier: GPL-3.0-or-later
// Who this browser is on the network: an id kept for good (so a device that
// comes back is recognised) and the name the user gives it in Settings. Kept
// in localStorage, read synchronously when a link opens.
import { FORMAT_VERSION } from '@simulacrum/core';
import pkg from '../../package.json';

const ID_KEY = 'simulacrum-instance';

export const APP_VERSION: string = pkg.version;
export { FORMAT_VERSION };

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return 'i-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const WIN_KEY = 'simulacrum-window';

let memo: string | null = null;

/**
 * The window's own part of the id, for an output window opened by the
 * central (board AI): the browser's id is shared by all its windows. Read from
 * `?win=` and kept for this window's reloads; none for an ordinary window.
 */
export function windowSuffix(search: string = location.search, store: Pick<Storage, 'getItem' | 'setItem'> | null = sessionStorageOrNull()): string | null {
  const win = new URLSearchParams(search).get('win');
  const valid = (x: string | null) => (x && /^[0-9a-f]{2,16}$/.test(x) ? x : null);
  if (valid(win)) {
    try {
      store?.setItem(WIN_KEY, win!);
    } catch {
      // Not kept: a reload of this window joins as another.
    }
    return win;
  }
  try {
    return valid(store?.getItem(WIN_KEY) ?? null);
  } catch {
    return null;
  }
}

function sessionStorageOrNull(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** The same id for this browser across reloads, plus the window's part in an output window; one per session if storage is refused. */
export function instanceId(): string {
  if (memo) return memo;
  try {
    memo = localStorage.getItem(ID_KEY);
    if (!memo) {
      memo = randomId();
      localStorage.setItem(ID_KEY, memo);
    }
  } catch {
    memo = randomId();
  }
  const win = windowSuffix();
  if (win) memo = `${memo}-w${win}`;
  return memo;
}

/** A name to start with, from the browser and the system, until the user gives one. */
export function defaultDeviceName(ua: string = navigator.userAgent): string {
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return system ? `${browser} · ${system}` : browser;
}
