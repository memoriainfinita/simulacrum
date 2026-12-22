// SPDX-License-Identifier: GPL-3.0-or-later
// The camera's cutout (decision of 2026-12-21): the stage's fit, what the hole covers, what falls under it.
import { describe, expect, it } from 'vitest';
import { fit, holeOver, larger, NO_INSETS, stageFit, underHole } from '../src/actor/geometry.ts';

// Measured on the Xiaomi on 2026-12-06 (state.md, Status): full screen 366 x 813, safe-area-inset-top 36,
// the cutout covering 25.5 px of the top of the fiction's screen, a 390 x 844 phone.
const XIAOMI = { w: 366, h: 813, insets: { top: 36, right: 0, bottom: 0, left: 0 } };

describe('stageFit', () => {
  it('is the plain fit unless the device asks to stay clear of the cutout', () => {
    expect(stageFit(390, 844, XIAOMI.w, XIAOMI.h, XIAOMI.insets, false)).toEqual(fit(390, 844, XIAOMI.w, XIAOMI.h));
  });
  it('inside, fits the window minus the insets, below the hole', () => {
    const f = stageFit(390, 844, XIAOMI.w, XIAOMI.h, XIAOMI.insets, true);
    expect(f.y).toBeGreaterThanOrEqual(36);
    expect(f.y + 844 * f.scale).toBeLessThanOrEqual(XIAOMI.h + 1e-9);
    expect(holeOver(390, 844, XIAOMI.w, XIAOMI.h, f, XIAOMI.insets)).toEqual(NO_INSETS);
  });
});

describe('holeOver', () => {
  it('gives what was measured on the Xiaomi: 25.5 CSS px, in profile pixels', () => {
    const f = fit(390, 844, XIAOMI.w, XIAOMI.h);
    const hole = holeOver(390, 844, XIAOMI.w, XIAOMI.h, f, XIAOMI.insets);
    expect(hole.top * f.scale).toBeCloseTo(25.5, 0);
    expect(hole.top).toBeCloseTo(27.2, 1);
    expect([hole.right, hole.bottom, hole.left]).toEqual([0, 0, 0]);
  });
  it('is nothing when the letterbox band is wider than the inset (landscape: a 10.5 px band)', () => {
    const f = fit(844, 390, 813, 366);
    expect(holeOver(844, 390, 813, 366, f, { top: 0, right: 0, bottom: 0, left: 8 })).toEqual(NO_INSETS);
    expect(holeOver(844, 390, 813, 366, f, { top: 0, right: 0, bottom: 0, left: 36 }).left).toBeGreaterThan(0);
  });
  it('never goes past the screen', () => {
    const f = fit(100, 100, 100, 100);
    expect(holeOver(100, 100, 100, 100, f, { top: 500, right: 0, bottom: 0, left: 0 }).top).toBe(100);
  });
});

describe('underHole', () => {
  const el = (id: string, x: number, y: number, w: number, h: number) => ({ id, frame: { x, y, w, h } });
  const hole = { top: 27.2, right: 0, bottom: 0, left: 0 };
  it('finds what reaches into the hole, and only that', () => {
    const r = underHole([el('a', 0, 0, 390, 844), el('b', 20, 10, 50, 50), el('c', 20, 30, 50, 50), el('off', 0, -100, 50, 50), el('empty', 0, 0, 0, 0)], hole, 390, 844);
    expect(r.map((e) => e.id)).toEqual(['a', 'b']);
  });
  it('finds nothing without a hole', () => {
    expect(underHole([el('a', 0, 0, 10, 10)], NO_INSETS, 390, 844)).toEqual([]);
  });
});

describe('larger', () => {
  it('keeps the larger margin on each side', () => {
    expect(larger({ top: 47, right: 0, bottom: 34, left: 0 }, { top: 27.2, right: 5, bottom: 0, left: 0 })).toEqual({ top: 47, right: 5, bottom: 34, left: 0 });
  });
});
