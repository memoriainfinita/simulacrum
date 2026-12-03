// SPDX-License-Identifier: GPL-3.0-or-later
// The calibration's arithmetic (board AK), without the DOM: the screen's real
// rate from the intervals between frames, the frames lost, and the shutter
// speeds that do not beat against that rate.
import type { Device } from '@simulacrum/core';

type DeviceType = Device['type'];

export interface FrameMeasure {
  /** Frames per second, to one decimal. */
  hz: number;
  /** Intervals that took the place of two frames or more. */
  dropped: number;
  /** Frames expected over the measure. */
  total: number;
}

/**
 * From the intervals between `requestAnimationFrame` calls, in milliseconds.
 * The median is the screen's frame: a dropped frame shows up as an interval
 * of two or more of it, and counts once for each frame it swallowed.
 */
export function measureFrames(intervals: readonly number[]): FrameMeasure | null {
  const ok = intervals.filter((x) => x > 0 && Number.isFinite(x));
  if (ok.length < 10) return null;
  const sorted = [...ok].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  let dropped = 0;
  let total = 0;
  for (const x of ok) {
    const frames = Math.max(1, Math.round(x / median));
    total += frames;
    dropped += frames - 1;
  }
  return { hz: Math.round(10_000 / median) / 10, dropped, total };
}

/** Refresh rates offered by type: PC and monitor add 144 and 165 Hz. */
export function refreshRates(type: DeviceType): number[] {
  return type === 'pc' || type === 'monitor' ? [60, 90, 120, 144, 165] : [60, 90, 120];
}

export const SHUTTERS = [48, 50, 60, 100] as const;

/** The usual rate nearest to a measured one: 59.9 is 60, 119.6 is 120. */
export function nominalHz(hz: number): number {
  const common = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];
  return common.reduce((best, x) => (Math.abs(x - hz) < Math.abs(best - hz) ? x : best), common[0]!);
}

/**
 * Shutters, as 1/x, whose exposure holds a whole number of the screen's
 * frames: no bands roll through the picture. Among the usual ones of a film
 * camera, the slowest first; it is a suggestion, the decision is the camera's.
 */
export function cleanShutters(refreshHz: number): number[] {
  const hz = nominalHz(refreshHz);
  const candidates = [24, 25, 30, 40, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165];
  return candidates.filter((x) => Number.isInteger(hz / x) && hz / x >= 1).sort((a, b) => a - b);
}
