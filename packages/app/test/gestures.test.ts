// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { TouchGestures, THRESHOLDS, type Gesture } from '../src/actor/gestures.ts';

/** Timers driven by hand: advance(ms) fires what is due. */
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        due.set(++seq, { at: now + ms, fn });
        return seq;
      },
      clear: (id: unknown) => void due.delete(id as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...due]) {
        if (t.at <= now) {
          due.delete(id);
          t.fn();
        }
      }
    },
    get now() {
      return now;
    },
  };
}

function setup() {
  const clock = fakeTimers();
  const out: Gesture[] = [];
  const g = new TouchGestures((x) => out.push(x), clock.timers);
  const kinds = () => out.map((x) => (x.kind === 'swipe' ? `swipe-${x.direction}` : x.kind));
  return { clock, g, out, kinds };
}

describe('touch gestures', () => {
  it('a short touch is a tap at once, at the down point', () => {
    const { clock, g, out } = setup();
    g.down(100, 200, clock.now);
    clock.advance(80);
    g.up(102, 201, clock.now);
    expect(out).toEqual([{ kind: 'tap', x: 100, y: 200 }]);
  });

  it('a second tap inside the window and the slop is a doubleTap, not another tap', () => {
    const { clock, g, kinds } = setup();
    g.down(100, 100, clock.now);
    g.up(100, 100, clock.now + 50);
    clock.advance(THRESHOLDS.doubleTapMs - 10);
    g.down(110, 105, clock.now);
    g.up(110, 105, clock.now + 40);
    expect(kinds()).toEqual(['tap', 'doubleTap']);
  });

  it('a second tap after the window, or too far, is a tap', () => {
    const { clock, g, kinds } = setup();
    g.down(100, 100, clock.now);
    g.up(100, 100, clock.now);
    clock.advance(THRESHOLDS.doubleTapMs + 50);
    g.down(100, 100, clock.now);
    g.up(100, 100, clock.now);
    clock.advance(100);
    g.down(200, 100, clock.now);
    g.up(200, 100, clock.now);
    expect(kinds()).toEqual(['tap', 'tap', 'tap']);
  });

  it('a third tap after a doubleTap starts again', () => {
    const { clock, g, kinds } = setup();
    for (let i = 0; i < 3; i++) {
      g.down(50, 50, clock.now);
      g.up(50, 50, clock.now + 30);
      clock.advance(100);
    }
    expect(kinds()).toEqual(['tap', 'doubleTap', 'tap']);
  });

  it('held still is a longPress at the threshold, and the release adds nothing', () => {
    const { clock, g, kinds } = setup();
    g.down(10, 10, clock.now);
    clock.advance(THRESHOLDS.longPressMs - 1);
    expect(kinds()).toEqual([]);
    clock.advance(1);
    expect(kinds()).toEqual(['longPress']);
    g.up(10, 10, clock.now + 400);
    expect(kinds()).toEqual(['longPress']);
  });

  it('moving past the distance is a swipe by the dominant axis, with drags on the way', () => {
    const { clock, g, kinds } = setup();
    g.down(200, 400, clock.now);
    g.move(200 - THRESHOLDS.swipePx + 1, 402, clock.now + 10);
    expect(kinds()).toEqual([]);
    g.move(150, 410, clock.now + 30);
    clock.advance(THRESHOLDS.longPressMs + 100);
    g.up(120, 412, clock.now);
    expect(kinds()).toEqual(['drag', 'dragEnd', 'swipe-left']);
  });

  it('vertical swipes up and down', () => {
    const { clock, g, out } = setup();
    g.down(0, 300, clock.now);
    g.move(5, 200, clock.now);
    g.up(5, 200, clock.now);
    g.down(0, 300, clock.now);
    g.move(5, 400, clock.now);
    g.up(5, 400, clock.now);
    expect(out.filter((x) => x.kind === 'swipe').map((x) => x.kind === 'swipe' && x.direction)).toEqual(['up', 'down']);
  });

  it('cancel drops the touch: no tap, no longPress', () => {
    const { clock, g, kinds } = setup();
    g.down(10, 10, clock.now);
    g.cancel();
    clock.advance(1000);
    g.up(10, 10, clock.now);
    expect(kinds()).toEqual([]);
  });
});
