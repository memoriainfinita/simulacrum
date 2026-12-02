// SPDX-License-Identifier: GPL-3.0-or-later
// Preparar (boards N, N2, AI, AS): what each kind of device checks before
// entering the simulation, what this browser looks like, and whether the
// profile fits its screen. Without the DOM, so it can be tested.
import type { Device } from '@simulacrum/core';

type DeviceType = Device['type'];

/** What this browser seems to be: a monitor is a PC's window, so it is never seen as one. */
export function apparentType(ua: string, maxTouchPoints: number): 'phone' | 'tablet' | 'pc' {
  if (/iPhone|iPod/.test(ua)) return 'phone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'tablet';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'phone' : 'tablet';
  if (/Mobi/.test(ua)) return 'phone';
  return 'pc';
}

/** The warning of board AX, without blocking: a monitor can be any window. */
export function typeMismatch(chosen: DeviceType, apparent: ReturnType<typeof apparentType>): boolean {
  return chosen !== 'monitor' && chosen !== apparent;
}

export const isWindows = (ua: string) => /Windows/.test(ua);

export type CheckId = 'installed' | 'fullscreen' | 'wakeLock' | 'fit' | 'orientation' | 'sound' | 'storage' | 'calibration' | 'offline' | 'inputLock' | 'noSleep' | 'cursor';

/**
 * A check and how much it weighs: `required` ones are what the simulation
 * needs, `optional` ones help, `system` ones are done outside the browser
 * (it cannot see them), `later` ones come with a later block.
 */
export interface CheckSpec {
  id: CheckId;
  weight: 'required' | 'optional' | 'system' | 'later';
}

const c = (id: CheckId, weight: CheckSpec['weight'] = 'required'): CheckSpec => ({ id, weight });

/** N for phones and tablets, N2 for a PC, AI for a monitor. */
export function checksFor(type: DeviceType): CheckSpec[] {
  switch (type) {
    case 'phone':
    case 'tablet':
      return [c('installed'), c('fullscreen'), c('wakeLock'), c('fit'), c('orientation'), c('sound'), c('storage'), c('calibration', 'later'), c('offline')];
    case 'pc':
      return [c('fullscreen'), c('inputLock'), c('noSleep', 'system'), c('fit'), c('sound'), c('storage'), c('calibration', 'later'), c('offline'), c('installed', 'optional')];
    case 'monitor':
      return [c('fullscreen'), c('noSleep', 'system'), c('cursor'), c('sound', 'optional'), c('installed', 'optional')];
  }
}

export type BeforeId =
  | 'dnd'
  | 'notifications'
  | 'brightness'
  | 'alarms'
  | 'dndWindows'
  | 'notificationsWindows'
  | 'updatesWindows'
  | 'dndPc'
  | 'notificationsPc'
  | 'updatesPc'
  | 'otherApps'
  | 'batteryCharged';

/** "Antes de rodar" (AS): marked by hand; the battery too when the browser cannot read it. */
export function beforeFor(type: DeviceType, windows: boolean, batteryReadable: boolean): BeforeId[] {
  const list: BeforeId[] =
    type === 'phone' || type === 'tablet'
      ? ['dnd', 'notifications', 'brightness', 'alarms']
      : windows
        ? ['dndWindows', 'notificationsWindows', 'updatesWindows', 'otherApps']
        : ['dndPc', 'notificationsPc', 'updatesPc', 'otherApps'];
  // A monitor hangs from a PC on mains power.
  if (!batteryReadable && type !== 'monitor') list.push('batteryCharged');
  return list;
}

/** Under this battery level the operator and the device are told to charge it. */
export const LOW_BATTERY = 0.2;

export interface Profile {
  width: number;
  height: number;
  orientation: 'portrait' | 'landscape';
}

/**
 * Whether the profile fills this screen: the screen is turned to the
 * profile's orientation (the device locks it), and ratios within 1 % count as
 * the same (rounding of CSS pixels).
 */
export function fitCheck(profile: Profile, screenW: number, screenH: number): { status: 'ok' } | { status: 'bands'; screen: string; profile: string } {
  const long = Math.max(screenW, screenH);
  const short = Math.min(screenW, screenH);
  const [w, h] = profile.orientation === 'portrait' ? [short, long] : [long, short];
  const a = w / h;
  const b = profile.width / profile.height;
  if (Math.abs(a / b - 1) <= 0.01) return { status: 'ok' };
  return { status: 'bands', screen: `${Math.round(w)} × ${Math.round(h)}`, profile: `${profile.width} × ${profile.height}` };
}
