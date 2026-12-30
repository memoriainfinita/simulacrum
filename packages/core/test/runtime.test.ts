// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createDeviceState } from '../src/engine/step.ts';
import type { Effect } from '../src/engine/types.ts';
import { initialState, parseLog, replay } from '../src/log/inputLog.ts';
import type { Snapshot } from '../src/log/snapshot.ts';
import type { Clock, MediaOutput, Storage, Transport } from '../src/ports.ts';
import type { Wire } from '../src/protocol/wire.ts';
import { DeviceRuntime, type RuntimePorts } from '../src/runtime/deviceRuntime.ts';
import { laptop, marta, phone, S } from './helpers.ts';

class FakeClock implements Clock {
  constructor(
    public mono = 0,
    public wallUs = 1_700_000_000 * S,
  ) {}
  monotonic() {
    return this.mono;
  }
  wall() {
    return this.wallUs;
  }
  tick(us: number) {
    this.mono += us;
    this.wallUs += us;
  }
}

/** A bus that delivers every message to every other endpoint, synchronously. */
class Bus {
  private handlers = new Map<string, (m: Wire) => void>();
  sent: Wire[] = [];
  endpoint(name: string): Transport {
    return {
      send: (m) => {
        this.sent.push(m);
        for (const [other, h] of this.handlers) if (other !== name) h(m);
      },
      onReceive: (h) => {
        this.handlers.set(name, h);
        return () => this.handlers.delete(name);
      },
    };
  }
}

class MemoryStorage implements Storage {
  logs = new Map<string, string>();
  snapshot: Snapshot | null = null;
  async loadProject() {
    return null;
  }
  async saveProject() {}
  async appendLog(projectId: string, takeId: string, run: number, deviceId: string, lines: string) {
    const key = `${projectId}/${takeId}#${run}/${deviceId}`;
    this.logs.set(key, (this.logs.get(key) ?? '') + lines);
  }
  async readLog(projectId: string, takeId: string, run: number, deviceId: string) {
    return this.logs.get(`${projectId}/${takeId}#${run}/${deviceId}`) ?? null;
  }
  async saveSnapshot(s: Snapshot) {
    this.snapshot = JSON.parse(JSON.stringify(s));
  }
  async loadSnapshot() {
    return this.snapshot;
  }
}

class Output implements MediaOutput {
  effects: Effect[] = [];
  apply(e: Effect) {
    this.effects.push(e);
  }
}

function ports(clock: Clock, transport: Transport, storage = new MemoryStorage()): RuntimePorts & { storage: MemoryStorage; output: Output } {
  return { clock, transport, storage, output: new Output() };
}

describe('DeviceRuntime', () => {
  it('wires two devices: a click on the laptop reaches the phone conversation', () => {
    const bus = new Bus();
    // Phone clock runs 338.7 ms behind the central (laptop).
    const cPhone = new FakeClock(0);
    const cLaptop = new FakeClock(338_700);
    const p = marta();
    const ctxPhone = phone(p);
    const ctxLaptop = laptop(p);
    const rPhone = new DeviceRuntime(ctxPhone, createDeviceState(ctxPhone, { centralUs: 338_700, takeId: 'take-2', autoStart: true }), ports(cPhone, bus.endpoint('phone')), { projectId: 'p', offsetUs: 338_700 });
    const rLaptop = new DeviceRuntime(ctxLaptop, createDeviceState(ctxLaptop, { centralUs: 338_700, takeId: 'take-2', autoStart: true }), ports(cLaptop, bus.endpoint('laptop')), { projectId: 'p', offsetUs: 0 });

    // The host wakes the phone when asked to.
    const wakeAt = rPhone.nextWakeMonotonic();
    expect(wakeAt).toBe(500_000);
    cPhone.mono = wakeAt!;
    cLaptop.mono = wakeAt! + 338_700;
    rPhone.wake();
    expect(rPhone.state.started).toBe(true);

    cPhone.tick(2 * S);
    cLaptop.tick(2 * S);
    rLaptop.input({ type: 'pointer', gesture: 'click', target: { kind: 'element', elementId: 'e-send' }, x: 900, y: 530 });
    expect(bus.sent.map((m) => m.type)).toEqual(['message']);
    expect(rPhone.state.receivedMessages).toEqual(['msg-arrived']);
    rLaptop.dispose();
    rPhone.dispose();
  });

  it('writes a log that replays to the same state', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(3_600_000);
    r.wake();
    clock.tick(1 * S);
    r.input({ type: 'pointer', gesture: 'tap', target: { kind: 'element', elementId: 'e-accept' }, x: 280, y: 740 });
    await r.flushLog();
    clock.tick(1 * S);
    r.input({ type: 'pointerMove', x: 10, y: 10 });
    r.wake();
    await r.flushLog();

    const parsed = parseLog((await io.storage.readLog('p', 'take-1', 0, 'dev-phone'))!);
    expect(parsed.status).toBe('ok');
    if (parsed.status !== 'ok') return;
    const replayed = replay(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), [
      ...parsed.log.inputs,
      { type: 'advance', centralUs: r.centralNow() },
    ]);
    expect(replayed.state).toEqual(r.state);
    expect(io.output.effects.some((e) => e.type === 'playSound')).toBe(true);
    expect(bus.sent.some((m) => m.type === 'variableOp')).toBe(true);
  });

  it('resumes after a reboot and fires what fell due while it was off', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(4 * S);
    r.wake();
    expect(r.state.screen.id).toBe('s-call');
    await r.saveSnapshot();
    r.dispose();

    // Off for 25 s; the monotonic clock starts from zero again.
    const after = new FakeClock(0, clock.wallUs + 25 * S);
    const out = ports(after, bus.endpoint('phone2'), io.storage);
    const resumed = DeviceRuntime.resume(ctx, io.storage.snapshot!, out, 'p');
    expect(resumed).not.toBeNull();
    // The missed-call signal (3 s + 20 s) fell in the gap.
    expect(resumed!.state.screen.id).toBe('s-lock');
    expect(resumed!.state.sounds).toHaveLength(0);
    expect(resumed!.centralNow()).toBe(29 * S);
    // The ring that ended in the gap is not played and stopped again; the screen change is not replayed.
    expect(out.output.effects.filter((e) => e.type === 'playSound' || e.type === 'stopSound' || e.type === 'navigate')).toEqual([]);
  });

  it('a snapshot saved while idle resumes at the right scene time', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(10 * S);
    r.wake();
    // Nothing happens for 5 s, then the snapshot is saved.
    clock.tick(5 * S);
    await r.saveSnapshot();
    const before = r.centralNow();
    const after = new FakeClock(0, clock.wallUs);
    const resumed = DeviceRuntime.resume(ctx, io.storage.snapshot!, ports(after, bus.endpoint('phone2'), io.storage), 'p');
    expect(resumed!.centralNow()).toBe(before);
  });

  it('puts the ringing sound back from its position when resuming', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(5 * S);
    r.wake();
    await r.saveSnapshot();
    const out = ports(new FakeClock(0, clock.wallUs + 2 * S), bus.endpoint('phone2'), io.storage);
    DeviceRuntime.resume(ctx, io.storage.snapshot!, out, 'p');
    // Scene 00:00 is central 0.5 s: at central 7 s the ring started at 3 s has played 3.5 s.
    expect(out.output.effects.filter((e) => e.type === 'playSound')).toEqual([{ type: 'playSound', key: 1, mediaId: 'm-ring', offsetUs: 3_500_000, loop: true }]);
  });

  it('a sound that started while the device was off plays from its position', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(2 * S);
    r.wake();
    await r.saveSnapshot();
    const out = ports(new FakeClock(0, clock.wallUs + 5 * S), bus.endpoint('phone2'), io.storage);
    const resumed = DeviceRuntime.resume(ctx, io.storage.snapshot!, out, 'p');
    expect(resumed!.state.screen.id).toBe('s-call');
    // Central 7 s is scene 6.5 s; the ring began at scene 3 s.
    expect(out.output.effects.filter((e) => e.type === 'playSound')).toEqual([{ type: 'playSound', key: 1, mediaId: 'm-ring', offsetUs: 3_500_000, loop: true }]);
    // What other devices must know still goes out.
    expect(bus.sent.some((m) => m.type === 'variableOp')).toBe(true);
  });

  it('replays the same take after the offset is corrected backwards', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(4 * S);
    r.wake();
    // The missed call takes the phone back to the lock screen at scene 23 s.
    clock.tick(19_500_000);
    r.wake();
    expect(r.state.screen.id).toBe('s-lock');
    // A new offset measure moves central time back 0.5 s; the actor taps "accept".
    r.setOffset(-500_000);
    r.input({ type: 'pointer', gesture: 'tap', target: { kind: 'element', elementId: 'e-accept' }, x: 0, y: 0 });
    await r.flushLog();
    const parsed = parseLog((await io.storage.readLog('p', 'take-1', 0, 'dev-phone'))!);
    if (parsed.status !== 'ok') throw new Error('log');
    const replayed = replay(ctx, initialState(ctx, parsed.log.header), parsed.log.inputs);
    expect(replayed.state.screen.id).toBe('s-lock');
    expect(replayed.state).toEqual(r.state);
  });

  it('a reset to another take starts that take’s log with its own header', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(4 * S);
    r.wake();
    bus.endpoint('operator').send({ type: 'clock', command: { kind: 'reset', run: 1, takeId: 'take-2' } });
    clock.tick(2 * S);
    r.input({ type: 'pointerMove', x: 1, y: 1 });
    await r.flushLog();
    const first = parseLog((await io.storage.readLog('p', 'take-1', 0, 'dev-phone'))!);
    const second = parseLog((await io.storage.readLog('p', 'take-2', 1, 'dev-phone'))!);
    if (first.status !== 'ok' || second.status !== 'ok') throw new Error('logs');
    expect(first.log.inputs.map((i) => i.type)).toEqual(['clock']);
    expect(second.log.header).toMatchObject({ takeId: 'take-2', origin: { run: 1, centralUs: 4 * S } });
    expect(second.log.inputs.map((i) => i.type)).toEqual(['pointerMove']);
    const replayed = replay(ctx, initialState(ctx, second.log.header), second.log.inputs);
    expect(replayed.state).toEqual(r.state);
  });

  it('recording the same take again opens a new log and keeps the earlier attempt', async () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, bus.endpoint('phone'));
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    clock.tick(4 * S);
    r.input({ type: 'pointerMove', x: 1, y: 1 });
    bus.endpoint('operator').send({ type: 'clock', command: { kind: 'reset', run: 1, takeId: 'take-1' } });
    clock.tick(2 * S);
    r.input({ type: 'pointerMove', x: 2, y: 2 });
    await r.flushLog();
    const first = parseLog((await io.storage.readLog('p', 'take-1', 0, 'dev-phone'))!);
    const second = parseLog((await io.storage.readLog('p', 'take-1', 1, 'dev-phone'))!);
    if (first.status !== 'ok' || second.status !== 'ok') throw new Error('logs');
    expect(first.log.inputs.map((i) => i.type)).toEqual(['pointerMove', 'clock']);
    expect(second.log.header).toMatchObject({ takeId: 'take-1', origin: { run: 1 } });
    expect(second.log.inputs.map((i) => i.type)).toEqual(['pointerMove']);
    const replayed = replay(ctx, initialState(ctx, second.log.header), second.log.inputs);
    expect(replayed.state).toEqual(r.state);
  });

  it('applies operator commands addressed to it and ignores the rest', () => {
    const bus = new Bus();
    const clock = new FakeClock();
    const ctx = phone();
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: false }), ports(clock, bus.endpoint('phone')), { projectId: 'p', offsetUs: 0 });
    const operator = bus.endpoint('operator');
    operator.send({ type: 'clock', command: { kind: 'start', atCentralUs: 1 * S } });
    clock.tick(5 * S);
    r.wake();
    expect(r.state.screen.id).toBe('s-call');
    operator.send({ type: 'command', deviceId: 'dev-laptop', commandId: 'cmd-hangup' });
    expect(r.state.screen.id).toBe('s-call');
    operator.send({ type: 'command', deviceId: 'dev-phone', commandId: 'cmd-hangup' });
    expect(r.state.screen.id).toBe('s-lock');
  });

  it('keeps what a failed write could not save, header included, and writes nothing twice when two meet', async () => {
    const clock = new FakeClock();
    const ctx = phone();
    const io = ports(clock, new Bus().endpoint('phone'));
    const write = io.storage.appendLog.bind(io.storage);
    let fail = true;
    io.storage.appendLog = async (...a) => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      if (fail) throw new Error('quota');
      return write(...a);
    };
    const r = new DeviceRuntime(ctx, createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: true }), io, { projectId: 'p', offsetUs: 0 });
    const move = (x: number) => (clock.tick(S), r.input({ type: 'pointerMove', x, y: 0 }));
    move(1);
    await expect(r.flushLog()).rejects.toThrow('quota');
    fail = false;
    move(2);
    const first = r.flushLog();
    move(3);
    await Promise.all([first, r.flushLog()]);
    const parsed = parseLog((await io.storage.readLog('p', 'take-1', 0, 'dev-phone'))!);
    if (parsed.status !== 'ok') throw new Error(parsed.status);
    expect(parsed.log.inputs.map((i) => (i.type === 'pointerMove' ? i.x : null))).toEqual([1, 2, 3]);
  });
});
