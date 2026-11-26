// SPDX-License-Identifier: GPL-3.0-or-later
// Where each device's preview goes in the Stage panel, without the DOM. All of
// them in a grid that fits the panel; with too many to fit, rows of a usable
// size and the panel scrolls; one enlarged, the rest in a strip at its side or
// below it. Every tile keeps its place in the list, so the previews are moved,
// never rebuilt.

export interface Size {
  w: number;
  h: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PreviewLayout {
  /** One per device, in the order given; each includes its caption. */
  rects: Rect[];
  /** What the tiles take: larger than the panel when it has to scroll. */
  width: number;
  height: number;
}

export const GAP = 8;
export const CAPTION = 24;
/** The smallest screen a tile shows before the panel scrolls instead. */
export const MIN_SCREEN: Size = { w: 120, h: 90 };
const STRIP_SHARE = 0.22;
const STRIP_MIN = 96;
const STRIP_MAX = 220;
const STRIP_TILE_MIN = 64;
/** The most a strip screen is scaled, against the enlarged one. */
const STRIP_SCALE = 0.4;

/** The scale a device's screen gets in a cell of this size. */
const fitScale = (s: Size, cellW: number, cellH: number) => Math.min(cellW / s.w, cellH / s.h);

function grid(sizes: Size[], box: Size): PreviewLayout {
  const n = sizes.length;
  let best: { cols: number; rows: number; cellW: number; cellH: number; scale: number } | null = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (box.w - GAP * (cols - 1)) / cols;
    const cellH = (box.h - GAP * (rows - 1)) / rows - CAPTION;
    if (cellW <= 0 || cellH <= 0) continue;
    // The smallest device decides: every screen must stay readable.
    const scale = Math.min(...sizes.map((s) => fitScale(s, cellW, cellH)));
    if (!best || scale > best.scale) best = { cols, rows, cellW, cellH, scale };
  }
  if (best && best.cellW >= MIN_SCREEN.w && best.cellH >= MIN_SCREEN.h) {
    const { cols, cellW, cellH } = best;
    return { rects: sizes.map((_, i) => cell(i, cols, cellW, cellH + CAPTION)), width: box.w, height: box.h };
  }
  // Too many to fit: as many columns as the width holds, rows as tall as the tallest screen needs, and a scroll.
  const cols = Math.max(1, Math.floor((box.w + GAP) / (MIN_SCREEN.w + GAP)));
  const cellW = Math.max(MIN_SCREEN.w, (box.w - GAP * (cols - 1)) / cols);
  const ratio = Math.max(...sizes.map((s) => s.h / s.w));
  const cellH = Math.max(MIN_SCREEN.h, Math.min(cellW * ratio, box.h - CAPTION));
  const rows = Math.ceil(n / cols);
  return {
    rects: sizes.map((_, i) => cell(i, cols, cellW, cellH + CAPTION)),
    width: Math.max(box.w, cols * cellW + GAP * (cols - 1)),
    height: rows * (cellH + CAPTION) + GAP * (rows - 1),
  };
}

const cell = (i: number, cols: number, w: number, h: number): Rect => ({ x: (i % cols) * (w + GAP), y: Math.floor(i / cols) * (h + GAP), w, h });

function enlarged(sizes: Size[], box: Size, focus: number): PreviewLayout {
  const main = sizes[focus]!;
  const others = sizes.map((_, i) => i).filter((i) => i !== focus);
  const k = others.length;
  const rects: Rect[] = new Array(sizes.length);
  if (k === 0) {
    rects[focus] = { x: 0, y: 0, w: box.w, h: box.h };
    return { rects, width: box.w, height: box.h };
  }
  const clamp = (v: number) => Math.min(STRIP_MAX, Math.max(STRIP_MIN, v));
  const side = clamp(box.w * STRIP_SHARE);
  const below = clamp(box.h * STRIP_SHARE);
  // The strip goes where it costs the enlarged screen least.
  const sideScale = fitScale(main, box.w - side - GAP, box.h - CAPTION);
  const belowScale = fitScale(main, box.w, box.h - below - GAP - CAPTION);
  // The strip's screens stay well under the enlarged one, or enlarging would show nothing larger.
  const cap = STRIP_SCALE * Math.max(sideScale, belowScale);
  const maxW = Math.max(...others.map((i) => sizes[i]!.w));
  const maxH = Math.max(...others.map((i) => sizes[i]!.h));
  if (sideScale >= belowScale) {
    const stripW = Math.max(STRIP_MIN, Math.min(side, cap * maxW));
    const mainW = box.w - stripW - GAP;
    rects[focus] = { x: 0, y: 0, w: mainW, h: box.h };
    const tall = Math.max(...others.map((i) => sizes[i]!.h / sizes[i]!.w));
    const tileH = Math.max(STRIP_TILE_MIN, Math.min(Math.min(stripW * tall, cap * maxH) + CAPTION, (box.h - GAP * (k - 1)) / k));
    others.forEach((i, j) => (rects[i] = { x: mainW + GAP, y: j * (tileH + GAP), w: stripW, h: tileH }));
    return { rects, width: box.w, height: Math.max(box.h, k * tileH + GAP * (k - 1)) };
  }
  const stripH = Math.max(STRIP_MIN, Math.min(below, cap * maxH + CAPTION));
  const mainH = box.h - stripH - GAP;
  rects[focus] = { x: 0, y: 0, w: box.w, h: mainH };
  const wide = Math.max(...others.map((i) => sizes[i]!.w / sizes[i]!.h));
  const tileW = Math.max(STRIP_TILE_MIN, Math.min((stripH - CAPTION) * wide, cap * maxW, (box.w - GAP * (k - 1)) / k));
  others.forEach((i, j) => (rects[i] = { x: j * (tileW + GAP), y: mainH + GAP, w: tileW, h: stripH }));
  return { rects, width: Math.max(box.w, k * tileW + GAP * (k - 1)), height: box.h };
}

/** The tiles' places in a panel of `box` (its inner size), with one enlarged or none. */
export function previewLayout(sizes: Size[], box: Size, focus: number | null): PreviewLayout {
  if (sizes.length === 0 || box.w <= 0 || box.h <= 0) return { rects: sizes.map(() => ({ x: 0, y: 0, w: 0, h: 0 })), width: 0, height: 0 };
  return focus !== null && focus >= 0 && focus < sizes.length ? enlarged(sizes, box, focus) : grid(sizes, box);
}
