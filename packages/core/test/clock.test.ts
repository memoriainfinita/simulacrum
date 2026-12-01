// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { directionOf, fictionInstant, fictionStart, formatDuration, formatFictionTime } from '../src/clock/fiction.ts';
import { estimateOffset } from '../src/clock/offset.ts';
import { frameTimeUs, inSlate, pauseClock, sceneTimeAt, startClock, stoppedClock } from '../src/clock/sceneClock.ts';
import type { Fiction } from '../src/model/schema.ts';

describe('scene clock', () => {
  it('starts after the slate, pauses and continues without it', () => {
    let c = startClock(stoppedClock(), 1_000_000, 500_000);
    expect(sceneTimeAt(c, 1_000_000)).toBe(-500_000);
    expect(inSlate(c, 1_200_000, 500_000)).toBe(true);
    expect(sceneTimeAt(c, 1_500_000)).toBe(0);
    c = pauseClock(c, 3_500_000);
    expect(sceneTimeAt(c, 9_000_000)).toBe(2_000_000);
    c = startClock(c, 10_000_000, 500_000);
    expect(sceneTimeAt(c, 10_000_000)).toBe(2_000_000);
  });

  it('computes frame instants without drift', () => {
    expect(frameTimeUs(24, 24)).toBe(1_000_000);
    expect(frameTimeUs(1, 24)).toBe(41_666);
    expect(frameTimeUs(24 * 3600, 24)).toBe(3_600_000_000);
    expect(frameTimeUs(30 * 60, 30)).toBe(60_000_000);
  });
});

describe('offset to the central device', () => {
  it('recovers a known offset and ignores slow samples', () => {
    const offset = -338_700;
    const sample = (t0: number, up: number, down: number) => ({ t0, t1: t0 + up + offset, t2: t0 + up + offset + 50, t3: t0 + up + 50 + down });
    const r = estimateOffset([sample(0, 4000, 4000), sample(100_000, 4200, 4200), sample(200_000, 40_000, 4000), sample(300_000, 4100, 4100)]);
    expect(r?.offsetUs).toBe(offset);
    expect(estimateOffset([])).toBeNull();
  });
});

describe('fiction time', () => {
  const fiction: Fiction = { mode: 'running', start: '2026-03-14T23:59:30', battery: 50, signal: 3, wifi: 2, carrier: '' };

  it('advances with the scene clock from 00:00, across midnight', () => {
    expect(new Date(fictionInstant(fiction, -1)).toISOString()).toBe('2026-03-14T23:59:30.000Z');
    expect(new Date(fictionInstant(fiction, 45_000_000)).toISOString()).toBe('2026-03-15T00:00:15.000Z');
    expect(fictionInstant({ ...fiction, mode: 'fixed' }, 45_000_000)).toBe(fictionInstant(fiction, 0));
  });

  it('keeps years below 100 as written and rejects dates that do not exist', () => {
    expect(new Date(fictionInstant({ ...fiction, start: '0050-06-01T12:00:00' }, 0)).getUTCFullYear()).toBe(50);
    expect(fictionStart('2026-02-30T10:00:00')).toBeNull();
    expect(fictionStart('2026-03-14T25:00:00')).toBeNull();
    expect(fictionStart('2028-02-29T23:59:59')).not.toBeNull();
  });

  it('formats with the locale of the fiction', () => {
    const t = fictionInstant({ ...fiction, start: '2026-03-14T21:47:00' }, 0);
    expect(formatFictionTime(t, 'es-ES')).toBe('21:47');
    expect(formatFictionTime(t, 'en-US')).toMatch(/^9:47\s?PM$/);
    expect(formatDuration(75_000_000, 'es-ES')).toBe('1:15');
  });

  it('derives the writing direction from the locale', () => {
    expect(directionOf('ar')).toBe('rtl');
    expect(directionOf('he-IL')).toBe('rtl');
    expect(directionOf('ja-JP')).toBe('ltr');
    expect(directionOf('es')).toBe('ltr');
    expect(directionOf('not a locale')).toBe('ltr');
  });
});
