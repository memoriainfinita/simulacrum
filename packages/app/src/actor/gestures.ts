// SPDX-License-Identifier: GPL-3.0-or-later
// Touch gestures from one finger's down, move and up. Pure: time and timers
// come from outside, so tests drive it with a fake clock.
//
// A tap is sent at once, without waiting to see if a second one follows: the
// second tap within the double-tap window is sent as doubleTap instead of tap.
// Waiting would delay every tap of the play by the window.

export const THRESHOLDS = {
  /** Second tap within this time and distance of the first: doubleTap. */
  doubleTapMs: 300,
  doubleTapSlopPx: 24,
  /** Held without moving this long: longPress. */
  longPressMs: 500,
  /** Moved this far (CSS pixels of the real screen): swipe or drag, no longer a tap. */
  swipePx: 24,
} as const;

export type Thresholds = { [K in keyof typeof THRESHOLDS]: number };

export type Gesture =
  | { kind: 'tap' | 'doubleTap' | 'longPress'; x: number; y: number }
  | { kind: 'swipe'; direction: 'up' | 'down' | 'left' | 'right'; x: number; y: number }
  /** Movement while dragging, from the down point; for scrolling lists. */
  | { kind: 'drag'; dx: number; dy: number; x: number; y: number }
  | { kind: 'dragEnd'; x: number; y: number };

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

export class TouchGestures {
  private start: { x: number; y: number; ms: number } | null = null;
  private moved = false;
  private held = false;
  private timer: unknown = null;
  private lastTap: { x: number; y: number; ms: number } | null = null;

  constructor(
    private readonly emit: (g: Gesture) => void,
    private readonly timers: Timers,
    private readonly t: Thresholds = THRESHOLDS,
  ) {}

  get active(): boolean {
    return this.start !== null;
  }

  down(x: number, y: number, ms: number): void {
    this.cancel();
    this.start = { x, y, ms };
    this.moved = false;
    this.held = false;
    this.timer = this.timers.set(() => {
      this.timer = null;
      if (!this.start || this.moved) return;
      this.held = true;
      this.lastTap = null;
      this.emit({ kind: 'longPress', x: this.start.x, y: this.start.y });
    }, this.t.longPressMs);
  }

  move(x: number, y: number, _ms: number): void {
    const s = this.start;
    if (!s || this.held) return;
    const dx = x - s.x;
    const dy = y - s.y;
    if (!this.moved && Math.hypot(dx, dy) >= this.t.swipePx) {
      this.moved = true;
      this.clearTimer();
    }
    if (this.moved) this.emit({ kind: 'drag', dx, dy, x: s.x, y: s.y });
  }

  up(x: number, y: number, ms: number): void {
    const s = this.start;
    if (!s) return;
    this.start = null;
    this.clearTimer();
    if (this.held) return;
    if (this.moved) {
      const dx = x - s.x;
      const dy = y - s.y;
      this.emit({ kind: 'dragEnd', x: s.x, y: s.y });
      const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      this.emit({ kind: 'swipe', direction, x: s.x, y: s.y });
      this.lastTap = null;
      return;
    }
    const last = this.lastTap;
    if (last && ms - last.ms <= this.t.doubleTapMs && Math.hypot(s.x - last.x, s.y - last.y) <= this.t.doubleTapSlopPx) {
      this.lastTap = null;
      this.emit({ kind: 'doubleTap', x: s.x, y: s.y });
      return;
    }
    this.lastTap = { x: s.x, y: s.y, ms };
    this.emit({ kind: 'tap', x: s.x, y: s.y });
  }

  /** The finger left without a gesture (a second finger, the system took it). */
  cancel(): void {
    this.clearTimer();
    this.start = null;
    this.moved = false;
    this.held = false;
  }

  private clearTimer(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }
}
