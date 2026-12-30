// SPDX-License-Identifier: GPL-3.0-or-later
// A joined device in the simulation, linked to the central (block 12, part 4):
// the scene clock and what the other devices send arrive through the central;
// what this one sends, its log, its notices, where it is (status) and its
// state for the replica go to it. Until the central says where the scene
// stands (`take`) the device waits and takes no clock command.
import { effect, type ReadonlySignal } from '@preact/signals';
import { replicaUpdate, sceneTimeAt, shiftCentral, type DeviceState, type Storage, type Transport, type Wire } from '@simulacrum/core';
import type { ActorHost } from '../actor/host.ts';
import { noStorage } from '../ports/storage.ts';
import type { CentralLink } from './centralLink.ts';
import { trace } from '../dev/trace.ts';
import { attemptKey } from './attemptLogs.ts';
import { stateForTake } from './takeState.ts';

/** What reaches the engine from the central. */
const INPUTS = new Set<Wire['type']>(['clock', 'message', 'variableOp', 'command', 'restartTake']);
/** What the engine and the host send that the central relays. */
const OUTPUTS = new Set<Wire['type']>(['message', 'variableOp', 'notice']);
const REPLICA_EVERY_MS = 100;
const BATTERY_EVERY_MS = 30_000;

type Take = Extract<Wire, { type: 'take' }>;
type Status = Extract<Wire, { type: 'status' }>;

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}

export class DeviceLink {
  readonly transport: Transport;
  readonly storage: Storage;
  private host: ActorHost | null = null;
  private joined = false;
  private handlers = new Set<(m: Wire) => void>();
  private stops: (() => void)[] = [];
  private seq = 0;
  private sent: DeviceState | null = null;
  private battery: { level: number; charging: boolean } | null = null;
  private lastStatus = '';
  private state: Status['state'] = 'ready';
  private readonly base: (() => void)[] = [];
  /** The central whose time the host's state is on, and its offset then. */
  private timeOf: { instanceId: string; offsetUs: number } | null = null;
  /** The device's own state the central gave back, for the take that follows. */
  private resume: Extract<Wire, { type: 'resumeState' }> | null = null;
  /** The attempts the central has put this device in: their log is sent to it, also what is left once they end. */
  private readonly attempts = new Set<string>();
  /** Log written while there was no central: sent when there is one again. */
  private unsent: Extract<Wire, { type: 'log' }>[] = [];

  constructor(
    private readonly central: CentralLink,
    private readonly deviceId: string,
    /** The scene records its takes (Tomas): the log goes to the central. */
    record: boolean,
    /** "Antes de rodar" as marked in Preparar (AS), for the operator's panel. */
    private readonly checks: ReadonlySignal<{ done: number; of: number } | null> | null = null,
  ) {
    this.transport = {
      send: (m) => {
        if (OUTPUTS.has(m.type)) central.send(m);
      },
      onReceive: (handler) => {
        this.handlers.add(handler);
        return () => this.handlers.delete(handler);
      },
    };
    this.storage = {
      ...noStorage,
      appendLog: async (_projectId, takeId, run, deviceId, text) => {
        // Before the central says where the scene stands there is no attempt of its to keep.
        if (!record || !this.attempts.has(attemptKey(takeId, run))) return;
        const m = { type: 'log', takeId, run, deviceId, text } as const;
        if (central.current.peek()) central.send(m);
        else this.unsent.push(m);
      },
    };
    this.base.push(
      central.onMessage((m) => this.receive(m)),
      // Linked again (Reemparejar, a takeover): where it is, and a full replica.
      effect(() => {
        if (!central.current.value) return;
        this.lastStatus = '';
        this.sent = null;
        this.sendStatus();
        const unsent = this.unsent;
        this.unsent = [];
        for (const m of unsent) central.send(m);
      }),
    );
    void this.readBattery();
  }

  /** The host playing the scene, once started; null when it rests. */
  attach(host: ActorHost | null): void {
    this.host = host;
    for (const s of this.stops) s();
    this.stops = [];
    this.joined = false;
    this.attempts.clear();
    this.sent = null;
    this.timeOf = null;
    if (!host) {
      this.setState('rest');
      return;
    }
    this.stops.push(
      // The central's clock against this device's. Another central (a takeover) keeps
      // another time: the state moves onto it, so the scene goes on where it was.
      effect(() => {
        const s = this.central.current.value;
        const e = s?.estimate.value;
        const instanceId = s?.remote.value?.instanceId;
        if (!e || !instanceId) return;
        const before = this.timeOf;
        if (before && before.instanceId !== instanceId) host.replace(shiftCentral(host.state, e.offsetUs - before.offsetUs));
        this.timeOf = { instanceId, offsetUs: e.offsetUs };
        host.setOffset(e.offsetUs);
      }),
      effect(() => {
        void host.frame.value;
        void host.shoot.value;
        this.sendStatus();
      }),
    );
    const timer = setInterval(() => this.sendReplica(), REPLICA_EVERY_MS);
    const battery = setInterval(() => void this.readBattery(), BATTERY_EVERY_MS);
    this.stops.push(() => clearInterval(timer), () => clearInterval(battery));
    this.setState('simulation');
  }

  dispose(): void {
    for (const s of this.stops) s();
    this.stops = [];
    this.host = null;
    this.setState('ready');
    for (const s of this.base) s();
  }

  private setState(state: Status['state']): void {
    this.state = state;
    this.sendStatus();
  }

  private sendStatus(): void {
    const screenId = this.state === 'simulation' ? (this.host?.frame.peek()?.state.screen.id ?? null) : null;
    const checks = this.checks?.peek() ?? null;
    const shoot = this.state === 'simulation' ? this.host?.shoot.peek() : undefined;
    const m: Status = {
      type: 'status',
      deviceId: this.deviceId,
      state: this.state,
      screenId,
      battery: this.battery ? Math.round(this.battery.level * 100) : null,
      charging: this.battery?.charging ?? null,
      ...(checks ? { checks } : {}),
      ...(shoot ? { shoot: { ...shoot } } : {}),
    };
    const key = JSON.stringify(m);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.central.send(m);
  }

  private sendReplica(): void {
    const host = this.host;
    if (!host) return;
    const next = host.state;
    if (next === this.sent) return;
    const u = replicaUpdate(this.sent, next, ++this.seq);
    this.sent = next;
    this.central.send({ type: 'replica', deviceId: this.deviceId, seq: u.seq, full: u.full, changes: u.changes as Record<string, unknown>, ...(u.vars ? { vars: u.vars } : {}) });
  }

  private async readBattery(): Promise<void> {
    const get = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
    if (!get) return;
    try {
      const b = await get.call(navigator);
      this.battery = { level: b.level, charging: b.charging };
      this.sendStatus();
    } catch {
      // Not given: "no disponible" in the operator's panel.
    }
  }

  private receive(m: Wire): void {
    if (m.type === 'resumeState') {
      // Kept for the take that follows it (net/liveStage.ts sends them together).
      if (m.deviceId === this.deviceId) this.resume = m;
      return;
    }
    if (m.type === 'take') return this.take(m);
    if (m.type === 'replicaRequest') {
      if (m.deviceId !== this.deviceId) return;
      this.sent = null;
      this.sendReplica();
      return;
    }
    // The operator's live orders over the scene (K, AK, AP): also before the central says where the scene stands.
    if (m.type === 'shoot' || m.type === 'slateNow') {
      if (m.deviceId !== this.deviceId || !this.host) return;
      if (m.type === 'slateNow') return this.host.showSlate();
      const { type: _, deviceId: __, ...patch } = m;
      this.host.setShoot(patch);
      return;
    }
    if (m.type === 'variableOp') trace('device.variableOp', { op: m.op, joined: this.joined, handlers: this.handlers.size, run: this.host?.state.run ?? null });
    if (!this.joined || !INPUTS.has(m.type)) return;
    for (const h of this.handlers) h(m);
  }

  /** Where the scene stands: this device goes there without firing what came before. */
  private take(m: Take): void {
    const host = this.host;
    if (!host || host.state.sceneId !== m.sceneId) return;
    const now = host.centralNow();
    const sceneUs = m.clock.running ? sceneTimeAt(m.clock, now) : m.clock.baseUs;
    // Back after leaving the page (net/rejoin.ts): its own state, as the central's replica had it, carried to now; else from the flow alone.
    const own = this.resume;
    this.resume = null;
    const left = own && own.takeId === m.takeId && own.run === m.run ? (own.state as unknown as DeviceState) : null;
    const state = stateForTake(host.ctx, m, left, now);
    // The attempt it leaves ends here: its log says so, and replace() sends what it still holds.
    if (this.joined && host.state.clock.running) {
      const end = Math.max(now, host.state.centralUs);
      host.inject({ type: 'clock', command: { kind: 'pause', atCentralUs: end }, centralUs: end });
    }
    this.joined = false;
    // Before the new state, whose log header carries it.
    if (m.lateUs !== undefined) host.setLate(m.lateUs);
    host.replace(state);
    this.attempts.add(attemptKey(m.takeId, m.run));
    this.joined = true;
    if (m.clock.running) {
      // In the slate (scene time below zero) it starts as the central did, so the slate ends together.
      const startAt = sceneUs > 0 ? now : m.clock.anchorUs - host.ctx.preRollUs;
      host.input({ type: 'clock', command: { kind: 'start', atCentralUs: startAt } });
    }
    this.sent = null;
  }
}
