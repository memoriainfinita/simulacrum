// SPDX-License-Identifier: GPL-3.0-or-later
// What keeps a real device and the central together: the lines of its log
// that count, where a `take` puts it, and the wait for a transfer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContext, createDeviceState, loadProject, sceneTimeAt, step, type DeviceState, type Wire } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { attemptKey, AttemptLogs, TAIL_MS } from '../src/net/attemptLogs.ts';
import { sendAndWait } from '../src/net/delivery.ts';
import { isThere, ownState, stateForTake } from '../src/net/takeState.ts';
import { sliceFiles, unusedFiles } from '../src/net/received.ts';

const loaded = loadProject(example);
if (loaded.status !== 'ok') throw new Error('fixture');
const project = loaded.value;
const S = 1_000_000;
const HEADER = '{"kind":"header","run":1}\n';
const A1 = attemptKey('take-1', 1);

describe('logs of the real devices', () => {
  it('keeps the whole attempt, and what was still to come when it ends', () => {
    const logs = new AttemptLogs();
    logs.told('phone', A1, true, 0);
    expect(logs.takes('phone', A1, HEADER + '{"a":1}\n', 10)).toBe(true);
    expect(logs.takes('phone', A1, '{"a":2}\n', 20)).toBe(true);
    logs.ended(A1, 100);
    logs.told('phone', attemptKey('take-1', 2), true, 101);
    expect(logs.takes('phone', A1, '{"pause":1}\n', 150)).toBe(true);
    expect(logs.takes('phone', A1, '{"late":1}\n', 100 + TAIL_MS)).toBe(false);
    expect(logs.takes('phone', attemptKey('take-1', 2), HEADER, 200)).toBe(true);
  });

  it('ends where the device starts another log in the same attempt', () => {
    const logs = new AttemptLogs();
    logs.told('phone', A1, true, 0);
    logs.takes('phone', A1, HEADER, 10);
    logs.told('phone', A1, true, 20);
    expect(logs.takes('phone', A1, '{"tail":1}\n', 30)).toBe(true);
    expect(logs.takes('phone', A1, HEADER, 40)).toBe(false);
    expect(logs.takes('phone', A1, '{"a":3}\n', 50)).toBe(false);
  });

  it('keeps nothing of a device that came in halfway, came back, or was never told', () => {
    const logs = new AttemptLogs();
    logs.told('phone', A1, false, 0);
    logs.told('phone', A1, true, 5);
    expect(logs.takes('phone', A1, HEADER, 10)).toBe(false);
    logs.told('tv', A1, true, 0);
    logs.entered('tv');
    logs.told('tv', A1, false, 10);
    expect(logs.takes('tv', A1, HEADER, 20)).toBe(false);
    expect(logs.takes('laptop', A1, HEADER, 20)).toBe(false);
  });
});

describe('where a take puts a device', () => {
  const ctx = createContext(project, 'scene-1', 'dev-phone');
  /** The phone started at 100 s of the central's time, its scene at `sceneUs`, with 5 in "intentos". */
  const playing = (sceneUs: number): DeviceState => {
    let s = createDeviceState(ctx, { centralUs: 100 * S, takeId: 'take-1', autoStart: false, mode: 'simulation', run: 1 });
    s = step(ctx, s, { type: 'clock', command: { kind: 'start', atCentralUs: 100 * S - ctx.preRollUs }, centralUs: 100 * S }).state;
    s = step(ctx, s, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'operator', atUs: 100 * S, seq: 1, run: 1, kind: 'set', value: 5 }, centralUs: 100 * S }).state;
    return step(ctx, s, { type: 'advance', centralUs: 100 * S + sceneUs }).state;
  };
  const paused = (baseUs: number) => ({ sceneId: 'scene-1', takeId: 'take-1', run: 1, clock: { running: false, baseUs, anchorUs: 0 } });
  const running = (sceneUs: number, nowUs: number) => ({ sceneId: 'scene-1', takeId: 'take-1', run: 1, clock: { running: true, baseUs: 0, anchorUs: nowUs - sceneUs } });

  it('tells a device that went on from one that is still there', () => {
    const s = playing(4 * S);
    const now = 106 * S;
    expect(sceneTimeAt(s.clock, now)).toBe(6 * S);
    expect(isThere(s, running(6 * S, now), now)).toBe(true);
    expect(isThere(s, running(6 * S + 200_000, now), now)).toBe(false);
    expect(isThere(s, paused(6 * S), now)).toBe(false);
    expect(isThere(s, { ...running(6 * S, now), run: 2 }, now)).toBe(false);
  });

  it('gives back the last own state that is not past the scene', () => {
    const now = 110 * S;
    const early = playing(2 * S);
    const late = playing(9 * S);
    expect(ownState([late, early], paused(5 * S), now)).toBe(early);
    expect(ownState([late, early], paused(9 * S), now)).toBe(late);
    expect(ownState([late], paused(5 * S), now)).toBe(null);
    expect(ownState([early], { ...paused(5 * S), run: 2 }, now)).toBe(null);
  });

  it('carries the own state to the scene time, also one that was paused when the scene went on', () => {
    const own = playing(2 * S);
    const stopped = step(ctx, own, { type: 'clock', command: { kind: 'pause', atCentralUs: 102 * S }, centralUs: 102 * S }).state;
    const now = 120 * S;
    for (const left of [own, stopped]) {
      const s = stateForTake(ctx, running(4 * S, now), left, now);
      expect(s.clock).toMatchObject({ running: false, baseUs: 4 * S, anchorUs: now });
      // The 5 it had, and the one the call at 3 s adds.
      expect(s.vars.values['v-count']).toBe(6);
      expect(s.screen.id).toBe('s-call');
    }
    // Past the scene, or without one of its own: the flow alone.
    const flow = stateForTake(ctx, paused(1 * S), playing(4 * S), now);
    expect(flow.clock.baseUs).toBe(1 * S);
    expect(flow.vars.values['v-count']).toBe(0);
    expect(flow.screen.id).toBe('s-lock');
  });
});

describe('the wait for a transfer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A session whose channel lets go `perSecond` bytes; the device answers when told. */
  function session(perSecond: number) {
    const listeners = new Set<(m: Wire) => void>();
    const low = new Set<() => void>();
    let sent = 0;
    const channel = {
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      readyState: 'open',
      send(d: ArrayBuffer) {
        sent += d.byteLength;
        this.bufferedAmount += d.byteLength;
      },
      addEventListener: (type: string, fn: () => void) => void (type === 'bufferedamountlow' && low.add(fn)),
      removeEventListener: (_: string, fn: () => void) => void low.delete(fn),
    };
    const drain = setInterval(() => {
      channel.bufferedAmount = Math.max(0, channel.bufferedAmount - perSecond / 10);
      if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) for (const fn of [...low]) (low.delete(fn), fn());
    }, 100);
    return {
      s: { open: { peek: () => true }, link: { files: channel }, onMessage: (cb: (m: Wire) => void) => (listeners.add(cb), () => listeners.delete(cb)) } as unknown as Parameters<typeof sendAndWait>[0],
      answer: (status: 'ok' | 'failed') => listeners.forEach((l) => l({ type: 'pushDone', transferId: 't-1', status })),
      sent: () => sent,
      listening: () => listeners.size,
      stop: () => clearInterval(drain),
    };
  }
  const files = [{ path: 'assets/v.mp4', data: new Blob([new Uint8Array(20_000_000)]) }];

  it('counts from the last byte, however slow the network', async () => {
    // 20 MB at 100 KB/s: 200 s, four times what it used to wait.
    const x = session(100_000);
    const result = sendAndWait(x.s, 't-1', files, () => {});
    let done = false;
    void result.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(190_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(x.sent()).toBeGreaterThan(20_000_000);
    x.answer('ok');
    expect(await result).toMatchObject({ status: 'ok' });
    expect(x.listening()).toBe(0);
    x.stop();
  });

  it('stops sending when the device answers before the end, and gives up on one that never does', async () => {
    const x = session(100_000);
    const result = sendAndWait(x.s, 't-1', files, () => {});
    await vi.advanceTimersByTimeAsync(10_000);
    x.answer('failed');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toMatchObject({ status: 'failed' });
    expect(x.sent()).toBeLessThan(5_000_000);
    x.stop();
    const y = session(100_000_000);
    const silent = sendAndWait(y.s, 't-1', files, () => {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await silent).toBe(null);
    expect(y.listening()).toBe(0);
    y.stop();
  });
});

describe('files a device was sent', () => {
  it('tells the ones no scene uses, the fonts cut for it counted as used', () => {
    const slice = { ...project, systems: [{ ...project.systems[0]!, subsets: { 'app:fonts/x.ttf': 'subsets/0123456789abcdef.ttf' } }] };
    const used = new Set(sliceFiles(slice));
    const file = project.media[0]!.file;
    expect(used.has(file)).toBe(true);
    expect(unusedFiles({ [file]: 'h', 'subsets/0123456789abcdef.ttf': 'h', 'subsets/ffffffffffffffff.ttf': 'h', 'assets/old.png': 'h' }, used)).toEqual(['subsets/ffffffffffffffff.ttf', 'assets/old.png']);
  });
});
