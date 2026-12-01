// SPDX-License-Identifier: GPL-3.0-or-later
// The screen editor without the DOM (boards G and H): new elements by type,
// moving with guides, resizing by a handle, free zones and layer order. Every
// coordinate is in the device profile's pixels, the ones the project keeps.
import type { Element, PlacedRole } from '@simulacrum/core';

export type ElementType = Element['type'];
export type Frame = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };
export type Size = { w: number; h: number };

/** Board G's palette, in its order; the system component last. */
export const PALETTE: readonly ElementType[] = ['image', 'text', 'button', 'field', 'list', 'conversation', 'video', 'shape', 'touchZone', 'system'];

/** Smallest side an element can be resized to. */
export const MIN_SIDE = 8;

/** Roles that fill the screen when placed: the rest start at their own size. */
const FULL_SCREEN_ROLES: readonly PlacedRole[] = ['call', 'lockScreen', 'desktop'];

const SIZE: Record<ElementType, Size> = {
  image: { w: 160, h: 160 },
  text: { w: 240, h: 40 },
  button: { w: 160, h: 48 },
  field: { w: 280, h: 44 },
  list: { w: 320, h: 240 },
  conversation: { w: 360, h: 480 },
  video: { w: 320, h: 180 },
  shape: { w: 120, h: 120 },
  touchZone: { w: 120, h: 80 },
  system: { w: 320, h: 200 },
};

export interface NewElementSpec {
  id: string;
  type: ElementType;
  /** Where it goes: its centre; the element stays inside the screen. */
  center: Point;
  screen: Size;
  /** Image and video: the medium chosen. */
  mediaId?: string;
  /** System component: its role. */
  role?: PlacedRole;
  /** Words a new element starts with, in the interface's language. */
  words: { text: string; button: string; contact: string; listItem: string };
}

const round = (n: number) => Math.round(n);

/** Keeps a frame inside the screen, as far as its size allows. */
export function clampFrame(f: Frame, screen: Size): Frame {
  const w = Math.min(f.w, screen.w);
  const h = Math.min(f.h, screen.h);
  return { x: round(Math.min(Math.max(f.x, 0), screen.w - w)), y: round(Math.min(Math.max(f.y, 0), screen.h - h)), w: round(w), h: round(h) };
}

export function newElement(spec: NewElementSpec): Element {
  const full = spec.type === 'system' && spec.role !== undefined && FULL_SCREEN_ROLES.includes(spec.role);
  const size = full ? spec.screen : SIZE[spec.type];
  const frame = clampFrame({ x: spec.center.x - size.w / 2, y: spec.center.y - size.h / 2, w: size.w, h: size.h }, spec.screen);
  const base = { id: spec.id, frame, rules: [] };
  switch (spec.type) {
    case 'image':
      return { ...base, type: 'image', mediaId: spec.mediaId ?? '' };
    case 'text':
      return { ...base, type: 'text', content: [{ text: spec.words.text }] };
    case 'button':
      return { ...base, type: 'button', label: [{ text: spec.words.button }] };
    case 'field':
      return { ...base, type: 'field', script: '' };
    case 'list':
      return { ...base, type: 'list', items: [1, 2, 3].map((n) => [{ text: `${spec.words.listItem} ${n}` }]) };
    case 'conversation':
      return { ...base, type: 'conversation', contact: spec.words.contact, readWhen: 'sent', items: [] };
    case 'video':
      return { ...base, type: 'video', mediaId: spec.mediaId ?? '', loop: false, autoplay: true };
    case 'shape':
      return { ...base, type: 'shape' };
    case 'touchZone':
      return { ...base, type: 'touchZone' };
    case 'system':
      return { ...base, type: 'system', role: spec.role ?? 'dialog', texts: {} };
  }
}

/** Image and video need a medium before they exist; the system component, a role. */
export const needsMedium = (type: ElementType): 'image' | 'video' | null => (type === 'image' ? 'image' : type === 'video' ? 'video' : null);

// ------------------------------------------------------------------ guides

export interface Guides {
  /** Vertical lines (x) and horizontal lines (y) the frame lined up with. */
  x: number[];
  y: number[];
}

/** The three lines of a frame along one axis: start, centre, end. */
const lines = (start: number, size: number) => [start, start + size / 2, start + size];

/**
 * A moved frame pulled onto the nearest edge or centre of the screen or of
 * another element, when one is within `threshold` (in profile pixels; the
 * caller divides its on-screen distance by the zoom).
 */
export function snapMove(f: Frame, others: readonly Frame[], screen: Size, threshold: number): { frame: Frame; guides: Guides } {
  const targetsX = [0, screen.w / 2, screen.w, ...others.flatMap((o) => lines(o.x, o.w))];
  const targetsY = [0, screen.h / 2, screen.h, ...others.flatMap((o) => lines(o.y, o.h))];
  const axis = (start: number, size: number, targets: number[]): { delta: number; at: number[] } => {
    let best: { delta: number; at: number[] } = { delta: 0, at: [] };
    let bestDist = threshold + 1;
    for (const own of lines(start, size)) {
      for (const t of targets) {
        const d = Math.abs(t - own);
        if (d < bestDist - 1e-9) {
          bestDist = d;
          best = { delta: t - own, at: [t] };
        } else if (Math.abs(d - bestDist) < 1e-9 && !best.at.includes(t) && Math.abs(t - own - best.delta) < 1e-9) best.at.push(t);
      }
    }
    return bestDist <= threshold ? best : { delta: 0, at: [] };
  };
  const ax = axis(f.x, f.w, targetsX);
  const ay = axis(f.y, f.h, targetsY);
  return { frame: { ...f, x: round(f.x + ax.delta), y: round(f.y + ay.delta) }, guides: { x: ax.at, y: ay.at } };
}

// ------------------------------------------------------------------ resizing

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * The frame after dragging `handle` by (dx, dy). The opposite side stays put;
 * a side never crosses it (MIN_SIDE). `keepRatio` (Mayús) keeps the starting
 * proportion, led by the larger change.
 */
export function resizeFrame(start: Frame, handle: Handle, dx: number, dy: number, keepRatio = false): Frame {
  let { x, y, w, h } = start;
  const east = handle.includes('e');
  const west = handle.includes('w');
  const north = handle.includes('n');
  const south = handle.includes('s');
  if (east) w = start.w + dx;
  if (west) w = start.w - dx;
  if (south) h = start.h + dy;
  if (north) h = start.h - dy;
  if (keepRatio && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h;
    const horizontal = east || west;
    const vertical = north || south;
    if (horizontal && vertical) {
      if (Math.abs(w / start.w) >= Math.abs(h / start.h)) h = w / ratio;
      else w = h * ratio;
    } else if (horizontal) h = w / ratio;
    else w = h * ratio;
  }
  w = Math.max(MIN_SIDE, w);
  h = Math.max(MIN_SIDE, h);
  if (west) x = start.x + start.w - w;
  if (north) y = start.y + start.h - h;
  // A side handle with the ratio kept grows the other axis around the centre.
  if (keepRatio && !(north || south)) y = start.y + (start.h - h) / 2;
  if (keepRatio && !(east || west)) x = start.x + (start.w - w) / 2;
  return { x: round(x), y: round(y), w: round(w), h: round(h) };
}

// ------------------------------------------------------------------ free zones

/** A free zone drawn on the screen: its bounding frame and its points inside it. */
export function zoneFromPoints(points: readonly Point[]): { frame: Frame; points: Point[] } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const frame = { x: round(x), y: round(y), w: Math.max(MIN_SIDE, round(Math.max(...xs) - x)), h: Math.max(MIN_SIDE, round(Math.max(...ys) - y)) };
  return { frame, points: points.map((p) => ({ x: round(p.x - frame.x), y: round(p.y - frame.y) })) };
}

/** A free zone's points after its frame is resized: they stretch with it. */
export function scalePoints(points: readonly Point[], from: Size, to: Size): Point[] {
  const sx = from.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 ? to.h / from.h : 1;
  return points.map((p) => ({ x: round(p.x * sx), y: round(p.y * sy) }));
}

/** Whether a point (in the frame's coordinates) is inside the polygon: even-odd rule, as clip-path uses. */
export function insidePolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Closing a free zone: a click this close to the first point (profile pixels) closes it. */
export const CLOSE_DISTANCE = 12;

export const nearFirst = (points: readonly Point[], p: Point, distance = CLOSE_DISTANCE): boolean =>
  points.length >= 3 && Math.hypot(points[0]!.x - p.x, points[0]!.y - p.y) <= distance;

// ------------------------------------------------------------------ layers

/**
 * The index an element moves to when brought forward (+1) or sent back (-1)
 * among `count` elements; null when it is already there. Later in the list
 * is drawn on top.
 */
export function layerTarget(index: number, by: 1 | -1, count: number): number | null {
  const to = index + by;
  return to < 0 || to >= count ? null : to;
}

/** A pasted copy lands a little lower and to the right, unless that leaves the screen. */
export function pastedFrame(f: Frame, screen: Size, offset = 16): Frame {
  const moved = { ...f, x: f.x + offset, y: f.y + offset };
  return moved.x + moved.w > screen.w || moved.y + moved.h > screen.h ? clampFrame(f, screen) : moved;
}
