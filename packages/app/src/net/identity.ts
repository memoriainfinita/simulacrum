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

let memo: string | null = null;

/** The same id for this browser across reloads; one per session if storage is refused. */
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
  return memo;
}

/** A name to start with, from the browser and the system, until the user gives one. */
export function defaultDeviceName(ua: string = navigator.userAgent): string {
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return system ? `${browser} · ${system}` : browser;
}
