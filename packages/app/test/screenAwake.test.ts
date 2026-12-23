// SPDX-License-Identifier: GPL-3.0-or-later
// An operator's Wake Lock (board AW) is let go when the view goes and before "Reintentar" asks again.
import { describe, expect, it } from 'vitest';
import { holdScreenAwake, type AwakePage, type Sentinel, type WakeLockApi } from '../src/system/useScreenAwake.ts';

function fakeLock() {
  const held: Sentinel[] = [];
  let pending: ((s: Sentinel) => void)[] = [];
  const make = (): Sentinel => {
    const cbs: (() => void)[] = [];
    const s: Sentinel = {
      released: false,
      release: async () => {
        if (s.released) return;
        s.released = true;
        held.splice(held.indexOf(s), 1);
        cbs.forEach((cb) => cb());
      },
      addEventListener: (_t, cb) => cbs.push(cb),
    };
    held.push(s);
    return s;
  };
  let slow = false;
  const api: WakeLockApi = {
    request: () => (slow ? new Promise((r) => pending.push(() => r(make()))) : Promise.resolve(make())),
  };
  return {
    api,
    held,
    slow: () => (slow = true),
    answer: () => {
      pending.forEach((r) => r(null as never));
      pending = [];
    },
  };
}

const page = (): AwakePage & { show(v: boolean): void } => {
  let visible = true;
  const cbs = new Set<() => void>();
  return {
    visible: () => visible,
    onVisibility: (cb) => (cbs.add(cb), () => cbs.delete(cb)),
    show: (v) => ((visible = v), cbs.forEach((cb) => cb())),
  };
};

const tick = () => new Promise((r) => setTimeout(r));

describe('holdScreenAwake', () => {
  it('holds one lock and lets it go when stopped', async () => {
    const lock = fakeLock();
    const states: boolean[] = [];
    const stop = holdScreenAwake(lock.api, page(), (a) => states.push(a));
    await tick();
    expect(lock.held).toHaveLength(1);
    expect(states).toEqual([true]);
    stop();
    await tick();
    expect(lock.held).toHaveLength(0);
    expect(states).toEqual([true]);
  });

  it('holds a single lock across a retry', async () => {
    const lock = fakeLock();
    const p = page();
    const stop = holdScreenAwake(lock.api, p, () => {});
    await tick();
    stop();
    const again = holdScreenAwake(lock.api, p, () => {});
    await tick();
    expect(lock.held).toHaveLength(1);
    again();
    await tick();
    expect(lock.held).toHaveLength(0);
  });

  it('lets go a lock granted after it was stopped', async () => {
    const lock = fakeLock();
    lock.slow();
    const stop = holdScreenAwake(lock.api, page(), () => {});
    stop();
    lock.answer();
    await tick();
    expect(lock.held).toHaveLength(0);
  });

  it('stops listening for the page showing again', async () => {
    const lock = fakeLock();
    const p = page();
    const stop = holdScreenAwake(lock.api, p, () => {});
    await tick();
    stop();
    await tick();
    p.show(true);
    await tick();
    expect(lock.held).toHaveLength(0);
  });

  it('reports false without a Wake Lock', () => {
    const states: boolean[] = [];
    holdScreenAwake(undefined, page(), (a) => states.push(a))();
    expect(states).toEqual([false]);
  });
});
