// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { apparentType, beforeFor, checksFor, fitCheck, typeMismatch } from '../src/join/prepare.ts';
import { normalizeSettings } from '../src/settings.ts';

const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; 23078PND5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101 Firefox/155.0';

describe('Preparar', () => {
  it('tells what this browser looks like, and warns only on a mismatch that is not a monitor', () => {
    expect(apparentType(ANDROID_PHONE, 5)).toBe('phone');
    expect(apparentType(ANDROID_TABLET, 5)).toBe('tablet');
    // An iPad asks for the desktop site and says it is a Mac; its touch points give it away.
    expect(apparentType(IPAD_DESKTOP, 5)).toBe('tablet');
    expect(apparentType(IPAD_DESKTOP, 0)).toBe('pc');
    expect(apparentType(WINDOWS, 0)).toBe('pc');
    expect(typeMismatch('pc', 'phone')).toBe(true);
    expect(typeMismatch('phone', 'phone')).toBe(false);
    expect(typeMismatch('monitor', 'pc')).toBe(false);
  });

  it('checks what each kind of device needs (N, N2, AI)', () => {
    const ids = (type: Parameters<typeof checksFor>[0]) => checksFor(type).map((c) => (c.weight === 'required' ? c.id : `${c.id}:${c.weight}`));
    expect(ids('phone')).toEqual(['installed', 'fullscreen', 'wakeLock', 'fit', 'orientation', 'sound', 'storage', 'calibration:optional', 'offline']);
    expect(ids('pc')).toEqual(['fullscreen', 'inputLock', 'noSleep:system', 'fit', 'sound', 'storage', 'calibration:optional', 'offline', 'installed:optional']);
    expect(ids('monitor')).toEqual(['fullscreen', 'noSleep:system', 'cursor', 'sound:optional', 'calibration:optional', 'installed:optional']);
  });

  it('asks by hand what the browser cannot see (AS), the battery too without its API', () => {
    expect(beforeFor('phone', false, true)).toEqual(['dnd', 'notifications', 'brightness', 'alarms']);
    expect(beforeFor('tablet', false, false)).toEqual(['dnd', 'notifications', 'brightness', 'alarms', 'batteryCharged']);
    expect(beforeFor('pc', true, false)).toEqual(['dndWindows', 'notificationsWindows', 'updatesWindows', 'otherApps', 'batteryCharged']);
    expect(beforeFor('pc', false, true)).toEqual(['dndPc', 'notificationsPc', 'updatesPc', 'otherApps']);
    expect(beforeFor('monitor', true, false)).toEqual(['dndWindows', 'notificationsWindows', 'updatesWindows', 'otherApps']);
  });

  it('fits the profile to the screen turned its way, with bands when the ratio differs', () => {
    const portrait = { width: 393, height: 873, orientation: 'portrait' as const };
    // The Xiaomi's screen in CSS pixels, read while held sideways.
    expect(fitCheck(portrait, 873, 393)).toEqual({ status: 'ok' });
    expect(fitCheck(portrait, 392, 872)).toEqual({ status: 'ok' });
    expect(fitCheck(portrait, 1920, 1080)).toEqual({ status: 'bands', screen: '1080 × 1920', profile: '393 × 873' });
    expect(fitCheck({ width: 1920, height: 1080, orientation: 'landscape' }, 1080, 1920)).toEqual({ status: 'ok' });
  });
});

describe('network settings', () => {
  it('keeps the connection settings and refuses odd values', () => {
    expect(normalizeSettings({}).recoverConnection).toBe(true);
    expect(normalizeSettings({}).lateDropMs).toBe(2000);
    expect(normalizeSettings({ recoverConnection: false, lateDropMs: 5000 })).toMatchObject({ recoverConnection: false, lateDropMs: 5000 });
    expect(normalizeSettings({ lateDropMs: 3000 }).lateDropMs).toBe(2000);
  });
});
