// SPDX-License-Identifier: GPL-3.0-or-later
// The device's screen inside the real one: scaled to fit whole, centred, with letterbox.

/** Scale and offset that fit a W x H device into a vw x vh viewport (contain). */
export function fit(w: number, h: number, vw: number, vh: number): { scale: number; x: number; y: number } {
  const scale = Math.min(vw / w, vh / h);
  return { scale, x: (vw - w * scale) / 2, y: (vh - h * scale) / 2 };
}
