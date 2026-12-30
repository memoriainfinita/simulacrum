// SPDX-License-Identifier: GPL-3.0-or-later
// What the clean video of an attempt covers, and its audio (board T).
import { describe, expect, it } from 'vitest';
import { createDeviceState } from '../src/engine/step.ts';
import type { EngineInput } from '../src/engine/types.ts';
import { audioSample, audioSegments, exportSpan, frameCount } from '../src/log/exportPlan.ts';
import { newLog, replayFrames } from '../src/log/inputLog.ts';
import { Driver, phone, S } from './helpers.ts';

const recorded = (d: Driver): EngineInput[] => d.inputs.filter((i) => i.type !== 'advance');

describe('export span', () => {
  it('starts at 00:00 after the slate of a take that started by itself, ends at the last input', () => {
    const d = new Driver(phone());
    const z = d.state.clock.anchorUs;
    d.tap(z + 5 * S, 'e-accept');
    d.tap(z + 9 * S, 'e-accept');
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), d.ctx);
    log.inputs = recorded(d);
    const span = exportSpan(d.ctx, log)!;
    expect(span).toEqual({ zeroCentralUs: z, endCentralUs: z + 9 * S });
    expect(frameCount(span, 30)).toBe(9 * 30 + 1);
    expect(frameCount(span, 24)).toBe(9 * 24 + 1);
  });

  it('starts at the end of the slate after the operator\'s first Iniciar', () => {
    const d = new Driver(phone(), { autoStart: false });
    expect(d.state.clock.running).toBe(false);
    d.send(2 * S, { type: 'clock', command: { kind: 'start', atCentralUs: 3 * S } });
    const zero = d.state.clock.anchorUs;
    expect(zero).toBeGreaterThanOrEqual(3 * S);
    d.tap(zero + 4 * S, 'e-accept');
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: false }), d.ctx);
    log.inputs = recorded(d);
    expect(exportSpan(d.ctx, log)).toEqual({ zeroCentralUs: zero, endCentralUs: zero + 4 * S });
  });

  it('an Iniciar stopped during the slate does not count: 00:00 is the next one\'s', () => {
    const d = new Driver(phone(), { autoStart: false });
    const start = (at: number) => d.send(at, { type: 'clock', command: { kind: 'start', atCentralUs: at } });
    start(1 * S);
    d.send(1.2 * S, { type: 'clock', command: { kind: 'pause', atCentralUs: 1.2 * S } });
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: false }), d.ctx);
    log.inputs = recorded(d);
    expect(exportSpan(d.ctx, log)).toBeNull();
    start(20 * S);
    const zero = d.state.clock.anchorUs - d.state.clock.baseUs;
    // Paused and started again once running: 00:00 stays where it was.
    d.send(22 * S, { type: 'clock', command: { kind: 'pause', atCentralUs: 22 * S } });
    start(30 * S);
    d.tap(31 * S, 'e-accept');
    log.inputs = recorded(d);
    expect(zero).toBeGreaterThan(19 * S);
    expect(exportSpan(d.ctx, log)).toEqual({ zeroCentralUs: zero, endCentralUs: 31 * S });
  });

  it('is null for an attempt that never started', () => {
    const d = new Driver(phone(), { autoStart: false });
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: false }), d.ctx);
    expect(exportSpan(d.ctx, log)).toBeNull();
  });
});

describe('audio of the clean video', () => {
  it('joins the frames of a sound into one segment from where it starts to where it stops', () => {
    const d = new Driver(phone());
    const z = d.state.clock.anchorUs;
    // The fixture's ring starts with the call at 00:03; accepting stops it.
    d.tap(z + 6 * S, 'e-accept');
    d.at(z + 8 * S);
    const init = createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true });
    const samples = [...replayFrames(d.ctx, init, recorded(d), z, 30, 8 * 30 + 1)].map((f) => audioSample(f.state, f.centralUs, z));
    const segments = audioSegments(samples, 8 * S);
    const ring = segments.filter((s) => s.mediaId === 'm-ring');
    expect(ring).toHaveLength(1);
    expect(ring[0]!.fromUs).toBeGreaterThanOrEqual(3 * S);
    expect(ring[0]!.fromUs).toBeLessThan(3 * S + S / 30);
    expect(ring[0]!.offsetUs).toBeLessThan(S / 30);
    expect(ring[0]!.toUs).toBeGreaterThanOrEqual(6 * S);
    expect(ring[0]!.toUs).toBeLessThanOrEqual(6 * S + S / 30 + 1);
  });

  it('starts a new segment when the position jumps or the clock stops', () => {
    const samples = [
      { atUs: 0, sources: [{ key: '1', mediaId: 'm', loop: false, offsetUs: 0 }] },
      { atUs: 100, sources: [{ key: '1', mediaId: 'm', loop: false, offsetUs: 100 }] },
      { atUs: 200, sources: [] },
      { atUs: 300, sources: [{ key: '1', mediaId: 'm', loop: false, offsetUs: 100 }] },
      { atUs: 400, sources: [{ key: '1', mediaId: 'm', loop: false, offsetUs: 5000 }] },
    ];
    expect(audioSegments(samples, 500)).toEqual([
      { key: '1', mediaId: 'm', loop: false, fromUs: 0, toUs: 200, offsetUs: 0 },
      { key: '1', mediaId: 'm', loop: false, fromUs: 300, toUs: 400, offsetUs: 100 },
      { key: '1', mediaId: 'm', loop: false, fromUs: 400, toUs: 500, offsetUs: 5000 },
    ]);
  });
});
