// SPDX-License-Identifier: GPL-3.0-or-later
// resumeFrom: a device back after leaving the page takes up its own state (design of 2026-12-22).
import { describe, expect, it } from 'vitest';
import { resumeFrom, seek } from '../src/engine/seek.ts';
import { Driver, phone, S } from './helpers.ts';

const Z = 500_000;

describe('resumeFrom', () => {
  it('without input, reaches what seek reaches at the same instant', () => {
    const ctx = phone();
    for (const [left, back] of [[3 * S, 12 * S], [12 * S, 23 * S], [0, 31 * S]] as const) {
      const d = new Driver(ctx);
      d.at(Z + left);
      const r = resumeFrom(ctx, d.state, Z + back).state;
      const s = seek(ctx, 'take-1', back).state;
      expect(r.screen).toEqual(s.screen);
      expect(r.popup).toEqual(s.popup);
      expect(r.vars.values).toEqual(s.vars.values);
      expect(r.clock.running).toBe(false);
      expect(r.clock.baseUs).toBe(back);
    }
  });

  it('keeps what was done on the device, which seek loses', () => {
    const ctx = phone();
    const d = new Driver(ctx);
    d.at(Z + 3 * S);
    d.tap(Z + 5 * S, 'e-accept');
    d.at(Z + 7 * S);
    d.tap(Z + 7 * S + 1, 'e-conv');
    for (let i = 0; i < 4; i++) d.key(Z + 8 * S + i * 120_000, 'k');
    const r = resumeFrom(ctx, d.state, Z + 9 * S).state;
    const run = new Driver(ctx);
    run.state = d.state;
    run.at(Z + 9 * S);
    expect(r.screen).toEqual(run.state.screen);
    expect(r.vars.values).toEqual(run.state.vars.values);
    expect(r.screen).not.toEqual(seek(ctx, 'take-1', 9 * S).state.screen);
  });

  it('takes a paused state as it is', () => {
    const ctx = phone();
    const paused = seek(ctx, 'take-1', 12 * S).state;
    const r = resumeFrom(ctx, paused, Z + 40 * S).state;
    expect(r.clock).toEqual(paused.clock);
    expect(r.screen).toEqual(paused.screen);
  });
});
