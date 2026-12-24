// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { CAPTION, GAP, MIN_SCREEN, MIN_TILE_W, previewLayout, type Rect, type Size } from '../src/editor/previewGrid.ts';

const phone: Size = { w: 390, h: 844 };
const laptop: Size = { w: 1440, h: 900 };
const tv: Size = { w: 1920, h: 1080 };
/** How large a device's screen shows in its tile. */
const shown = (r: Rect, s: Size) => Math.min(r.w / s.w, (r.h - CAPTION) / s.h);
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlap = (rects: Rect[]) => rects.every((a, i) => rects.every((b, j) => i === j || !overlap(a, b)));
const inside = (r: Rect, w: number, h: number) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w + 0.01 && r.y + r.h <= h + 0.01;

describe('preview layout', () => {
  it('puts two devices side by side in a wide panel', () => {
    const l = previewLayout([phone, laptop], { w: 900, h: 400 }, null);
    expect(l.rects[0]!.y).toBe(l.rects[1]!.y);
    expect(l.rects[1]!.x).toBeGreaterThan(l.rects[0]!.x);
    expect(noOverlap(l.rects)).toBe(true);
    expect(l.rects.every((r) => inside(r, 900, 400))).toBe(true);
  });

  it('wraps many devices into rows that fit the panel', () => {
    const sizes = Array.from({ length: 6 }, () => phone);
    const l = previewLayout(sizes, { w: 900, h: 700 }, null);
    expect(new Set(l.rects.map((r) => r.y)).size).toBeGreaterThan(1);
    expect(l.height).toBe(700);
    expect(noOverlap(l.rects)).toBe(true);
    expect(l.rects.every((r) => inside(r, 900, 700))).toBe(true);
  });

  it('scrolls instead of shrinking screens below a usable size', () => {
    const sizes = Array.from({ length: 12 }, () => phone);
    const l = previewLayout(sizes, { w: 400, h: 300 }, null);
    expect(l.height).toBeGreaterThan(300);
    expect(l.rects.every((r) => r.w >= MIN_SCREEN.w && r.h - CAPTION >= MIN_SCREEN.h)).toBe(true);
    expect(noOverlap(l.rects)).toBe(true);
  });

  it('gives each tile the width its screen asks: two phones and a TV in one row, the phones large', () => {
    const sizes = [phone, phone, tv];
    const box = { w: 1700, h: 780 };
    const l = previewLayout(sizes, box, null);
    expect(new Set(l.rects.map((r) => r.y)).size).toBe(1);
    expect(noOverlap(l.rects)).toBe(true);
    expect(l.rects.every((r) => inside(r, box.w, box.h))).toBe(true);
    // The tiles hug their screens: no black bands to the sides of a phone.
    l.rects.forEach((r, i) => expect(r.w).toBeCloseTo(Math.max(MIN_TILE_W, sizes[i]!.w * shown(r, sizes[i]!)), 3));
    // Equal cells would give each phone about a third of the width at the TV's height; the row gives it much more.
    expect(shown(l.rects[0]!, phone) * phone.h).toBeGreaterThan(550);
  });

  it('keeps the order of the list and its screens alike in height within a row', () => {
    const sizes = [tv, phone, phone, phone, tv];
    const l = previewLayout(sizes, { w: 1400, h: 900 }, null);
    expect(noOverlap(l.rects)).toBe(true);
    for (let i = 1; i < sizes.length; i++) {
      const [a, b] = [l.rects[i - 1]!, l.rects[i]!];
      expect(b.y > a.y || (b.y === a.y && b.x > a.x)).toBe(true);
      if (a.y === b.y) expect(a.h).toBeCloseTo(b.h, 6);
    }
  });

  it('never makes a tile narrower than its caption needs', () => {
    const l = previewLayout([phone, phone, phone, phone], { w: 700, h: 300 }, null);
    expect(l.rects.every((r) => r.w >= MIN_TILE_W - 0.01)).toBe(true);
    expect(noOverlap(l.rects)).toBe(true);
    expect(l.rects.every((r) => inside(r, l.width, l.height))).toBe(true);
  });

  it('enlarges one and keeps the others in a strip', () => {
    const sizes = [phone, phone, laptop, phone];
    const l = previewLayout(sizes, { w: 1000, h: 600 }, 2);
    const main = l.rects[2]!;
    expect(l.rects.every((r, i) => i === 2 || r.w * r.h < main.w * main.h / 4)).toBe(true);
    expect(noOverlap(l.rects)).toBe(true);
    // A laptop in a wide panel leaves its strip below or at the side, never over it.
    expect(l.rects.filter((_, i) => i !== 2).every((r) => r.x >= main.x + main.w + GAP - 0.01 || r.y >= main.y + main.h + GAP - 0.01)).toBe(true);
  });

  it('shows the enlarged screen clearly larger, also in a short wide panel', () => {
    const screen = (r: Rect, s: Size) => Math.min(r.w / s.w, (r.h - CAPTION) / s.h);
    for (const box of [{ w: 920, h: 450 }, { w: 400, h: 900 }, { w: 1200, h: 700 }]) {
      const l = previewLayout([phone, phone, phone], box, 1);
      expect(screen(l.rects[1]!, phone)).toBeGreaterThan(2 * screen(l.rects[0]!, phone));
      expect(noOverlap(l.rects)).toBe(true);
    }
  });

  it('puts the strip where the enlarged screen loses least', () => {
    const tallPanel = previewLayout([laptop, phone], { w: 500, h: 900 }, 0);
    expect(tallPanel.rects[1]!.y).toBeGreaterThan(tallPanel.rects[0]!.y);
    const widePanel = previewLayout([phone, laptop], { w: 1200, h: 500 }, 0);
    expect(widePanel.rects[1]!.x).toBeGreaterThan(widePanel.rects[0]!.x);
  });

  it('gives a lone enlarged device the whole panel and ignores a focus out of range', () => {
    expect(previewLayout([phone], { w: 300, h: 300 }, 0).rects[0]).toEqual({ x: 0, y: 0, w: 300, h: 300 });
    expect(previewLayout([phone, phone], { w: 600, h: 300 }, 5)).toEqual(previewLayout([phone, phone], { w: 600, h: 300 }, null));
    expect(previewLayout([phone], { w: 0, h: 0 }, null).rects[0]).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});
