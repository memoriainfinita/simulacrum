// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { cleanShutters, measureFrames, nominalHz, refreshRates } from '../src/join/calibration.ts';

describe('calibration', () => {
  it('measures the rate from the median frame and counts the frames lost', () => {
    const frame = 1000 / 60;
    const intervals = Array.from({ length: 300 }, () => frame);
    intervals[10] = frame * 2;
    intervals[200] = frame * 3;
    expect(measureFrames(intervals)).toEqual({ hz: 60, dropped: 3, total: 303 });
    expect(measureFrames([16, 17])).toBeNull();
  });

  it('a slightly slow screen reads as itself, and as its usual rate for the shutters', () => {
    const m = measureFrames(Array.from({ length: 100 }, () => 1000 / 59.94))!;
    expect(m.hz).toBe(59.9);
    expect(nominalHz(m.hz)).toBe(60);
  });

  it('shutters that hold whole frames of the screen', () => {
    expect(cleanShutters(60)).toEqual([30, 60]);
    expect(cleanShutters(120)).toEqual([24, 30, 40, 60, 120]);
    expect(cleanShutters(50)).toEqual([25, 50]);
  });

  it('PC and monitor add 144 and 165 Hz', () => {
    expect(refreshRates('phone')).toEqual([60, 90, 120]);
    expect(refreshRates('monitor')).toEqual([60, 90, 120, 144, 165]);
  });
});
