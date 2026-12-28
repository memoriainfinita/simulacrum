// SPDX-License-Identifier: GPL-3.0-or-later
// Where each device's preview goes in the Stage panel, without the DOM. All of
// them in rows that fit the panel, each tile as wide as its screen's shape
// asks (a TV beside two phones: 2026-12-24); with too many to fit, a grid of
// a usable size and the panel scrolls; one enlarged, the rest in a strip at
// its side or below it. Every tile keeps its place in the list, so the
// previews are moved, never rebuilt.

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
/** A tile's own lines: its caption above (24 px) and, below, what it waits for (18 px, 2026-12-28). */
export const CAPTION = 42;
/** The smallest screen a tile shows before the panel scrolls instead. */
export const MIN_SCREEN: Size = { w: 120, h: 90 };
/** A tile is never narrower than this: its caption holds the name and its buttons. */
export const MIN_TILE_W = 160;
/** Up to this many devices every way of cutting them into rows is tried; past it, the grid. */
const ROWS_MAX = 8;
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

/**
 * Screen height that fills a row `width` wide; tiles under MIN_TILE_W keep
 * that width, their screen centred. -1 when the row does not fit even so.
 */
function rowHeight(aspects: number[], width: number): number {
  let fixed = new Set<number>();
  for (;;) {
    const free = aspects.filter((_, i) => !fixed.has(i));
    const room = width - GAP * (aspects.length - 1) - fixed.size * MIN_TILE_W;
    const sum = free.reduce((a, b) => a + b, 0);
    if (room < 0 || (room === 0 && free.length > 0)) return -1;
    if (free.length === 0) return MIN_TILE_W / Math.max(...aspects);
    const h = room / sum;
    const under = aspects.map((a, i) => (!fixed.has(i) && h * a < MIN_TILE_W ? i : -1)).filter((i) => i >= 0);
    if (under.length === 0) return h;
    fixed = new Set([...fixed, ...under]);
  }
}

/**
 * Rows in the list's order, every screen of a row as tall as the others: of
 * all the ways to cut the list into rows, the one whose smallest screen shows
 * largest. Null when even that leaves a screen under a usable size.
 */
function rows(sizes: Size[], box: Size): PreviewLayout | null {
  const n = sizes.length;
  if (n > ROWS_MAX) return null;
  const aspects = sizes.map((s) => s.w / s.h);
  let best: { cuts: number[][]; heights: number[]; score: number } | null = null;
  for (let mask = 0; mask < 1 << (n - 1); mask++) {
    const cuts: number[][] = [[0]];
    for (let i = 1; i < n; i++) (mask & (1 << (i - 1)) ? cuts.push([i]) : cuts[cuts.length - 1]!.push(i));
    let heights = cuts.map((row) => rowHeight(row.map((i) => aspects[i]!), box.w));
    if (heights.some((h) => h < 0)) continue;
    const room = box.h - cuts.length * CAPTION - GAP * (cuts.length - 1);
    if (room <= 0) continue;
    const total = heights.reduce((a, b) => a + b, 0);
    if (total > room) heights = heights.map((h) => (h * room) / total);
    // Screen area of the smallest; fewer rows win a tie.
    const score = Math.min(...cuts.flatMap((row, r) => row.map((i) => heights[r]! * heights[r]! * aspects[i]!)));
    if (!best || score > best.score * (1 + 1e-9)) best = { cuts, heights, score };
  }
  if (!best) return null;
  const { cuts, heights } = best;
  if (cuts.some((row, r) => row.some((i) => heights[r]! < MIN_SCREEN.h || heights[r]! * aspects[i]! < Math.min(MIN_SCREEN.w, MIN_TILE_W) / 2))) return null;
  const rects: Rect[] = new Array(n);
  const used = heights.reduce((a, h) => a + h + CAPTION, 0) + GAP * (cuts.length - 1);
  let y = Math.max(0, (box.h - used) / 2);
  cuts.forEach((row, r) => {
    const h = heights[r]!;
    const widths = row.map((i) => Math.max(MIN_TILE_W, h * aspects[i]!));
    const rowW = widths.reduce((a, b) => a + b, 0) + GAP * (row.length - 1);
    // A row narrower than the panel stays in its middle; one that cannot shrink further (tiles at MIN_TILE_W) starts at the left.
    let x = Math.max(0, (box.w - rowW) / 2);
    row.forEach((i, j) => {
      rects[i] = { x, y, w: widths[j]!, h: h + CAPTION };
      x += widths[j]! + GAP;
    });
    y += h + CAPTION + GAP;
  });
  const width = Math.max(box.w, ...rects.map((r) => r.x + r.w));
  return { rects, width, height: box.h };
}

/** The tiles' places in a panel of `box` (its inner size), with one enlarged or none. */
export function previewLayout(sizes: Size[], box: Size, focus: number | null): PreviewLayout {
  if (sizes.length === 0 || box.w <= 0 || box.h <= 0) return { rects: sizes.map(() => ({ x: 0, y: 0, w: 0, h: 0 })), width: 0, height: 0 };
  return focus !== null && focus >= 0 && focus < sizes.length ? enlarged(sizes, box, focus) : (rows(sizes, box) ?? grid(sizes, box));
}
