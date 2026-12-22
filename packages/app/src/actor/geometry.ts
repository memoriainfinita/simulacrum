// SPDX-License-Identifier: GPL-3.0-or-later
// The device's screen inside the real one: scaled to fit whole, centred, with letterbox.

/** Scale and offset that fit a W x H device into a vw x vh viewport (contain). */
export function fit(w: number, h: number, vw: number, vh: number): { scale: number; x: number; y: number } {
  const scale = Math.min(vw / w, vh / h);
  return { scale, x: (vw - w * scale) / 2, y: (vh - h * scale) / 2 };
}

/** Margins in CSS or profile pixels, side by side. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The stage's fit on the real screen: the whole window, or, when the device
 * asks for it (`profile.fitSafeArea`), the window minus the real screen's
 * safe-area insets (the camera's cutout, the system's bars).
 */
export function stageFit(w: number, h: number, vw: number, vh: number, insets: Insets, inside: boolean): { scale: number; x: number; y: number } {
  if (!inside) return fit(w, h, vw, vh);
  const f = fit(w, h, Math.max(1, vw - insets.left - insets.right), Math.max(1, vh - insets.top - insets.bottom));
  return { scale: f.scale, x: f.x + insets.left, y: f.y + insets.top };
}

/**
 * How far the real screen's insets reach over the device's screen, in the
 * profile's coordinates: what the camera's cutout covers of the fiction. The
 * letterbox takes its share first.
 */
export function holeOver(w: number, h: number, vw: number, vh: number, f: { scale: number; x: number; y: number }, insets: Insets): Insets {
  const k = f.scale > 0 ? f.scale : 1;
  const right = vw - f.x - w * k;
  const bottom = vh - f.y - h * k;
  const side = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v * 10) / 10));
  return { top: side((insets.top - f.y) / k, h), right: side((insets.right - right) / k, w), bottom: side((insets.bottom - bottom) / k, h), left: side((insets.left - f.x) / k, w) };
}

/** Side by side, the larger of two margins: where the system layers keep their content clear of both. */
export const larger = (a: Insets, b: Insets): Insets => ({ top: Math.max(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom), left: Math.max(a.left, b.left) });

export const isEmpty = (a: Insets) => a.top <= 0 && a.right <= 0 && a.bottom <= 0 && a.left <= 0;

/** The elements whose frame reaches under the hole, in a W x H screen. */
export function underHole<E extends { id: string; frame: { x: number; y: number; w: number; h: number } }>(elements: readonly E[], hole: Insets, w: number, h: number): E[] {
  return elements.filter(({ frame: r }) => {
    if (r.w <= 0 || r.h <= 0) return false;
    // Only what is on the screen: an element outside it is not under anything.
    if (r.x >= w || r.y >= h || r.x + r.w <= 0 || r.y + r.h <= 0) return false;
    return (hole.top > 0 && r.y < hole.top) || (hole.bottom > 0 && r.y + r.h > h - hole.bottom) || (hole.left > 0 && r.x < hole.left) || (hole.right > 0 && r.x + r.w > w - hole.right);
  });
}
