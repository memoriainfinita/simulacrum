// SPDX-License-Identifier: GPL-3.0-or-later
// The properties the clean-video export and the resume rely on.
import { describe, expect, it } from 'vitest';
import { seek } from '../src/engine/seek.ts';
import { createDeviceState, step } from '../src/engine/step.ts';
import type { DeviceState, EngineInput } from '../src/engine/types.ts';
import { initialState, newLog, optionsOf, parseLog, replay, replayFrames, serializeLog } from '../src/log/inputLog.ts';
import { resumeSnapshot, takeSnapshot } from '../src/log/snapshot.ts';
import { Driver, phone, S } from './helpers.ts';

const Z = 500_000;

/** A take with touches, typing, a remote message, a remote variable and a pause. */
function recordTake(): Driver {
  const d = new Driver(phone());
  d.at(Z + 3 * S);
  d.send(Z + 3 * S + 10, { type: 'pointerMove', x: 200, y: 700 });
  d.tap(Z + 5 * S, 'e-accept');
  d.at(Z + 7 * S);
  d.tap(Z + 7 * S + 1, 'e-conv');
  for (let i = 0; i < 9; i++) d.key(Z + 8 * S + i * 120_000, 'k');
  d.key(Z + 10 * S, 'Enter');
  d.send(Z + 11 * S, { type: 'message', envelope: { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Z + 11 * S - 4000, seq: 1, run: 0 } });
  d.send(Z + 12 * S, { type: 'variableOp', op: { variableId: 'v-count', deviceId: 'dev-laptop', atUs: Z + 12 * S - 3000, seq: 1, run: 0, kind: 'increment', value: 5 } });
  d.send(Z + 13 * S, { type: 'scroll', elementId: 'e-conv', offset: 300 });
  d.at(Z + 40 * S);
  return d;
}

const recorded = (d: Driver): EngineInput[] => d.inputs.filter((i) => i.type !== 'advance');

describe('determinism', () => {
  it('replaying the log twice gives identical states and effects', () => {
    const d = recordTake();
    const ctx = d.ctx;
    const init = () => createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true });
    const tail: EngineInput = { type: 'advance', centralUs: Z + 40 * S };
    const a = replay(ctx, init(), [...recorded(d), tail]);
    const b = replay(ctx, init(), [...recorded(d), tail]);
    expect(a).toEqual(b);
    expect(a.state).toEqual(d.state);
  });

  it('replays with the delay the messages were taken with when it was recorded', () => {
    const take = (options: { maxMessageDelayUs?: number }) => {
      const d = new Driver(phone(undefined, options));
      d.at(Z + 3 * S);
      d.send(Z + 11 * S, { type: 'message', envelope: { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Z + 8 * S, seq: 1, run: 0 } });
      return d;
    };
    const d = take({ maxMessageDelayUs: 5 * S });
    // Three seconds late: taken with 5, dropped with the usual 2.
    expect(d.state.receivedMessages).not.toEqual(take({}).state.receivedMessages);
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), d.ctx);
    log.inputs = recorded(d);
    const parsed = parseLog(serializeLog(log));
    if (parsed.status !== 'ok') throw new Error(parsed.status);
    expect(parsed.log.header.lateUs).toBe(5 * S);
    const ctx = phone(undefined, optionsOf(parsed.log.header));
    expect(replay(ctx, initialState(ctx, parsed.log.header), parsed.log.inputs).state.receivedMessages).toEqual(d.state.receivedMessages);
    // A log from before it was written down: 2 s, as it was then.
    const { lateUs: _, ...old } = log.header;
    expect(optionsOf(old)).toEqual({ maxMessageDelayUs: 2 * S });
    expect(parseLog(serializeLog({ ...log, header: old })).status).toBe('ok');
  });

  it('replays through the text log', () => {
    const d = recordTake();
    const log = newLog(createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), d.ctx);
    log.inputs = recorded(d);
    const parsed = parseLog(serializeLog(log));
    expect(parsed.status).toBe('ok');
    if (parsed.status !== 'ok') return;
    expect(parsed.engineDiffers).toBe(false);
    // The header alone rebuilds the state the take began in.
    const init = initialState(d.ctx, parsed.log.header);
    const r = replay(d.ctx, init, [...parsed.log.inputs, { type: 'advance', centralUs: Z + 40 * S }]);
    expect(r.state).toEqual(d.state);
  });

  it.each([24, 30, 60])('frame by frame at %i fps ends in the same state as the live take', (fps) => {
    const d = recordTake();
    const init = createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true });
    const frames = Math.ceil(((40 * S + Z) * fps) / S) + 1;
    let last: DeviceState | null = null;
    let navAt: number[] = [];
    for (const f of replayFrames(d.ctx, init, recorded(d), 0, fps, frames)) {
      last = f.state;
      navAt = navAt.concat(f.effects.filter((e) => e.type === 'navigate').map((e) => (e as { atUs: number }).atUs));
    }
    const live = step(d.ctx, d.state, { type: 'advance', centralUs: last!.centralUs }).state;
    expect(last).toEqual(live);
    // Signals fire at their exact instant, not rounded to the frame.
    expect(navAt).toContain(3 * S);
    expect(navAt).toContain(30 * S);
  });

  it('resuming from a snapshot mid-take is the same as not stopping', () => {
    const d = recordTake();
    const inputs = recorded(d);
    const init = createDeviceState(d.ctx, { centralUs: 0, takeId: 'take-1', autoStart: true });
    const cut = inputs.findIndex((i) => i.centralUs >= Z + 9 * S);
    const first = replay(d.ctx, init, inputs.slice(0, cut));
    // Saved at wall 1 000 s; the phone reboots and opens 3 s later in wall time.
    const snap = JSON.parse(JSON.stringify(takeSnapshot(first.state, 1_000 * S, first.state.centralUs)));
    const resumed = resumeSnapshot(snap, 1_003 * S);
    expect(resumed.status).toBe('ok');
    if (resumed.status !== 'ok') return;
    expect(resumed.centralNowUs).toBe(first.state.centralUs + 3 * S);
    const rest = replay(d.ctx, resumed.state, [...inputs.slice(cut), { type: 'advance', centralUs: Z + 40 * S }]);
    expect(rest.state).toEqual(d.state);
  });

  it('keeps playing sounds in the snapshot with their position', () => {
    const d = new Driver(phone());
    d.at(Z + 4 * S);
    const snap = takeSnapshot(d.state, 0, d.state.centralUs);
    expect(snap.state.sounds).toEqual([{ key: 1, mediaId: 'm-ring', startedAtUs: 3 * S, loop: true }]);
  });

  it('seek reaches the same state as running to the instant without input', () => {
    const ctx = phone();
    for (const t of [0, 3 * S, 12 * S, 23 * S, 31 * S]) {
      const sought = seek(ctx, 'take-1', t).state;
      const run = new Driver(ctx);
      run.at(Z + t);
      expect(sought.screen).toEqual(run.state.screen);
      expect(sought.popup).toEqual(run.state.popup);
      expect(sought.vars.values).toEqual(run.state.vars.values);
      expect(sought.sounds.map((s) => [s.mediaId, s.startedAtUs])).toEqual(run.state.sounds.map((s) => [s.mediaId, s.startedAtUs]));
      expect(sought.clock.running).toBe(false);
    }
  });
});
