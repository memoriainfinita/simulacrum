// SPDX-License-Identifier: GPL-3.0-or-later
// One clock (block 12, part 4): with real devices in the simulation, the
// editor's Iniciar, Parar, Reiniciar and Saltar a reach them too. The central
// is the hub: what a real device sends goes to the other real devices and to
// the previews of the ones that are not there; what those previews send goes
// to the real devices. The preview of a real device is its replica, drawn
// from the state it reports. Its log arrives here and is kept with the mark
// "Dispositivo". The operator's panel reads and drives all this.
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { applyReplica, update, type DeviceState, type Notice, type Value, type Wire } from '@simulacrum/core';
import type { ShootState } from '../actor/shoot.tsx';
import { ActorHost } from '../actor/host.ts';
import type { Rehearsal, TakePoint } from '../editor/rehearsal.ts';
import type { EditorStore } from '../editor/store.ts';
import { browserClock } from '../ports/clock.ts';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { logStorage, noStorage } from '../ports/storage.ts';
import { noTransport } from '../ports/transport.ts';
import type { CentralNet } from './central.ts';
import type { Deliveries } from './delivery.ts';
import type { PeerSession } from './peer.ts';
import { trace } from '../dev/trace.ts';

export type DeviceStatus = Extract<Wire, { type: 'status' }>;

export interface LiveDevice {
  status: DeviceStatus | null;
  notices: Notice[];
}

const NOTICES_KEPT = 30;

export const takeMessage = (p: TakePoint): Wire => ({ type: 'take', sceneId: p.sceneId, takeId: p.takeId, run: p.run, clock: { running: p.clock.running, baseUs: p.clock.baseUs, anchorUs: p.clock.anchorUs } });

export class LiveStage {
  /** deviceId → what its real device last said. */
  readonly devices = signal<Readonly<Record<string, LiveDevice>>>({});
  /** deviceId → the replica drawn in its preview. */
  readonly replicas = signal<ReadonlyMap<string, ActorHost>>(new Map());
  /** The clock reaches the devices only while the scene open in the editor is the active one. */
  readonly linked = computed(() => this.deliveries.activeSceneId.value === this.store.scene.value.id);
  /** Devices playing on real hardware now. */
  readonly live = computed<ReadonlySet<string>>(() => {
    const out = new Set<string>();
    if (!this.linked.value) return out;
    for (const [id, d] of Object.entries(this.devices.value)) if (d.status?.state === 'simulation' && this.deliveries.sessionOf(id)) out.add(id);
    return out;
  });
  private readonly states = new Map<string, { seq: number; state: DeviceState }>();
  /**
   * deviceId → its replica's last state when its link went while it played: given back when it comes back
   * to the same attempt (`resumeState`), so what was done on it (touches, typed text) is not lost.
   */
  private readonly left = new Map<string, DeviceState>();
  /** A device that played and lost its link (not one that left the simulation): the editor may open Reemparejar. */
  readonly gone = signal<{ deviceId: string; n: number } | null>(null);
  private readonly seen = new WeakSet<PeerSession>();
  private readonly stops: (() => void)[] = [];
  /**
   * What the operator sends is told apart by `operator:seq` on the devices, which keep what they saw
   * across a new central (takeover, or this one reloaded and paired again): each central counts from
   * its own start time, so it never repeats a number an earlier one used.
   */
  private opSeq = Date.now() * 1000;
  /** `to:messageId` → the envelope last carried to the real devices. */
  private readonly envelopes = new Map<string, Extract<Wire, { type: 'message' }>['envelope']>();
  private wasLive: ReadonlySet<string> = new Set();
  /**
   * deviceId → the take and run it was last told, how many times, and whether
   * from 00:00 paused. Each `take` gives the device a new runtime and a new log
   * header: its log is kept only when it holds the whole attempt, once.
   */
  private told = new Map<string, { key: string; times: number; fromStart: boolean }>();
  private recordedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly net: CentralNet,
    private readonly deliveries: Deliveries,
    private readonly rehearsal: Rehearsal,
    private readonly store: EditorStore,
    private readonly files: MediaFiles,
  ) {
    rehearsal.bus.live = () => this.live.peek();
    rehearsal.bus.out = (m) => {
      if (m.type === 'message' || m.type === 'variableOp') this.toLive(m, null);
    };
    this.stops.push(
      rehearsal.onNet((e) => {
        if (!this.linked.peek()) return;
        if (e.kind === 'clock') return this.toActors({ type: 'clock', command: e.command });
        for (const s of this.actorSessions()) this.sendTake(s, e.point);
      }),
      effect(() => {
        for (const s of this.net.peers.value) {
          if (this.seen.has(s)) continue;
          this.seen.add(s);
          s.onMessage((m) => this.receive(s, m));
        }
      }),
      // A replica only while its device plays the scene open here; its preview stands aside meanwhile
      // and, when the device leaves, follows its flow again from where the scene is.
      effect(() => {
        const live = this.live.value;
        for (const id of live) if (!this.wasLive.has(id)) this.rehearsal.silence(id);
        for (const id of this.wasLive)
          if (!live.has(id)) {
            const last = this.states.get(id)?.state;
            const lost = !this.deliveries.sessionOf(id);
            if (lost && last) this.left.set(id, last);
            if (lost) this.gone.value = { deviceId: id, n: (this.gone.peek()?.n ?? 0) + 1 };
            this.rehearsal.resync(id);
          }
        this.wasLive = new Set(live);
        for (const id of this.replicas.peek().keys()) if (!live.has(id)) this.dropReplica(id);
      }),
    );
  }

  dispose(): void {
    for (const s of this.stops) s();
    for (const id of this.replicas.peek().keys()) this.dropReplica(id);
  }

  /**
   * Taking over (board AV): these devices play the scene already. They are
   * not told where it stands again; each sends its replica. What they record
   * of the attempt under way stays on them: it was told by the central that went.
   */
  seed(deviceIds: readonly string[]): void {
    for (const id of deviceIds) {
      this.patch(id, { status: { type: 'status', deviceId: id, state: 'simulation', screenId: null, battery: null, charging: null } });
      this.deliveries.sessionOf(id)?.send({ type: 'replicaRequest', deviceId: id });
    }
  }

  /** Into or out of the simulation, from the panel (board E). */
  setSimulation(deviceId: string, on: boolean): void {
    this.deliveries.sessionOf(deviceId)?.send({ type: 'simulation', deviceId, on });
  }

  /** "Reiniciar toma" on one device: it joins the running scene from its start. */
  restartTake(deviceId: string): void {
    if (this.live.peek().has(deviceId)) this.deliveries.sessionOf(deviceId)?.send({ type: 'restartTake', deviceId });
    else this.rehearsal.hosts.peek().get(deviceId)?.input({ type: 'restartTake' });
  }

  /** Tracking and image correction, live (K, AK): the real device, or the preview of one that is not there. */
  setShoot(deviceId: string, patch: Partial<ShootState>): void {
    if (this.live.peek().has(deviceId)) this.deliveries.sessionOf(deviceId)?.send({ type: 'shoot', deviceId, ...patch });
    else this.rehearsal.hosts.peek().get(deviceId)?.setShoot(patch);
  }

  /** "Mostrar claqueta" (AP). */
  showSlate(deviceId: string): void {
    if (this.live.peek().has(deviceId)) this.deliveries.sessionOf(deviceId)?.send({ type: 'slateNow', deviceId });
    else this.rehearsal.hosts.peek().get(deviceId)?.showSlate();
  }

  /** "Calibrar" (AK): on the real device, in Preparar or in the simulation. */
  calibrate(deviceId: string): void {
    this.deliveries.sessionOf(deviceId)?.send({ type: 'calibrate', deviceId });
  }

  /** "Lanzar": an order of the scene, on one device. */
  fire(deviceId: string, commandId: string): void {
    if (this.live.peek().has(deviceId)) this.deliveries.sessionOf(deviceId)?.send({ type: 'command', deviceId, commandId });
    else this.rehearsal.hosts.peek().get(deviceId)?.input({ type: 'command', commandId });
  }

  /**
   * "Enviar ahora" (board AW): a message a device dropped for arriving late
   * goes to it again, sent now. It comes from the operator, so the device
   * does not take it for the one it already saw.
   */
  resend(deviceId: string, messageId: string): void {
    const envelope = this.envelopes.get(`${deviceId}:${messageId}`);
    if (!envelope || !this.live.peek().has(deviceId)) return;
    this.deliveries.sessionOf(deviceId)?.send({ type: 'message', envelope: { ...envelope, from: 'operator', seq: ++this.opSeq, sentAtUs: browserClock.monotonic(), run: this.rehearsal.point().run } });
  }

  /** A shared variable set by the operator, on every device of the scene. */
  setVariable(variableId: string, value: Value): void {
    const op = { variableId, deviceId: 'operator', atUs: browserClock.monotonic(), seq: ++this.opSeq, run: this.rehearsal.point().run, kind: 'set' as const, value };
    this.rehearsal.bus.broadcast({ type: 'variableOp', op });
    trace('central.setVariable', { op, live: [...this.live.peek()].map((id) => ({ id, session: !!this.deliveries.sessionOf(id), open: this.deliveries.sessionOf(id)?.open.peek() ?? null })) });
    this.toLive({ type: 'variableOp', op }, null);
  }

  private actorSessions(): PeerSession[] {
    return this.net.peers.peek().filter((s) => s.open.peek() && s.remote.peek()?.role === 'actor');
  }

  private sendTake(session: PeerSession, point: TakePoint): void {
    session.send(takeMessage(point));
    const remote = session.remote.peek();
    const deviceId = remote ? this.net.deviceOf(remote.instanceId)?.id : undefined;
    if (!deviceId || this.devices.peek()[deviceId]?.status?.state !== 'simulation') return;
    const key = `${point.takeId}#${point.run}`;
    const before = this.told.get(deviceId);
    const fromStart = !point.clock.running && point.clock.baseUs === 0;
    this.told.set(deviceId, before?.key === key ? { key, times: before.times + 1, fromStart: before.fromStart } : { key, times: 1, fromStart });
  }

  /** A device's log is kept when it is of the attempt being recorded and the device played all of it. */
  private keeps(deviceId: string, takeId: string, run: number): boolean {
    const attempt = this.rehearsal.attempt.peek();
    const told = this.told.get(deviceId);
    return attempt !== null && attempt.takeId === takeId && attempt.run === run && told?.key === `${takeId}#${run}` && told.times === 1 && told.fromStart;
  }

  private toActors(m: Wire): void {
    for (const s of this.actorSessions()) s.send(m);
  }

  /** To the real devices in the simulation, but the one it came from. */
  private toLive(m: Wire, from: string | null): void {
    // The last of each message to each device, for "Enviar ahora".
    if (m.type === 'message') this.envelopes.set(`${m.envelope.to}:${m.envelope.messageId}`, m.envelope);
    for (const id of this.live.peek()) if (id !== from) this.deliveries.sessionOf(id)?.send(m);
  }

  private patch(deviceId: string, change: Partial<LiveDevice>): void {
    const all = this.devices.peek();
    const before = all[deviceId] ?? { status: null, notices: [] };
    this.devices.value = { ...all, [deviceId]: { ...before, ...change } };
  }

  private receive(session: PeerSession, m: Wire): void {
    const remote = session.remote.peek();
    const deviceId = remote ? this.net.deviceOf(remote.instanceId)?.id : undefined;
    if (!deviceId) return;
    switch (m.type) {
      case 'status': {
        if (m.deviceId !== deviceId) return;
        const was = this.devices.peek()[deviceId]?.status?.state;
        this.patch(deviceId, { status: m });
        // Entering: where the scene stands, and its first full replica.
        if (m.state === 'simulation' && was !== 'simulation') {
          if (this.linked.peek()) {
            const point = this.rehearsal.point();
            const left = this.left.get(deviceId);
            this.left.delete(deviceId);
            // Back in the attempt it left: its own state first, which the take that follows carries to now.
            if (left && left.sceneId === point.sceneId && left.takeId === point.takeId && left.run === point.run)
              session.send({ type: 'resumeState', deviceId, takeId: left.takeId, run: left.run, state: left as unknown as Record<string, unknown> });
            this.sendTake(session, point);
          }
          session.send({ type: 'replicaRequest', deviceId });
        }
        return;
      }
      case 'replica': {
        if (m.deviceId !== deviceId) return;
        const next = applyReplica(this.states.get(deviceId) ?? null, { seq: m.seq, full: m.full, changes: m.changes as Partial<Record<keyof DeviceState, unknown>>, ...(m.vars !== undefined ? { vars: m.vars as never } : {}) });
        if (!next) {
          this.states.delete(deviceId);
          session.send({ type: 'replicaRequest', deviceId });
          return;
        }
        this.states.set(deviceId, next);
        void this.showReplica(deviceId, next.state);
        return;
      }
      case 'log':
        // Read-only (another tab holds the project): this editor keeps no takes, as with its previews.
        if (m.deviceId !== deviceId || this.store.readOnly.peek() || !this.keeps(deviceId, m.takeId, m.run)) return;
        void logStorage.appendLog(this.store.project.peek().id, m.takeId, m.run, m.deviceId, m.text).then(() => {
          // The takes list reads the logs again, once the burst is in.
          clearTimeout(this.recordedTimer);
          this.recordedTimer = setTimeout(() => this.rehearsal.recorded.value++, 300);
        });
        return;
      case 'calibration': {
        // The profile a device measured (AK), kept in the project as an edit that can be undone.
        if (m.deviceId !== deviceId || this.store.readOnly.peek()) return;
        const device = this.store.project.peek().devices.find((d) => d.id === deviceId);
        if (!device) return;
        this.store.apply(update(this.store.project.peek(), { kind: 'device', deviceId }, { calibration: m.profile }), undefined, { code: 'calibration', params: { name: device.name } });
        return;
      }
      case 'cutout': {
        // What the camera's cutout of the real device covers (2026-12-21): kept with the device, so the editor marks it.
        if (m.deviceId !== deviceId || this.store.readOnly.peek()) return;
        const device = this.store.project.peek().devices.find((d) => d.id === deviceId);
        if (!device) return;
        const area = m.area && (m.area.top > 0 || m.area.right > 0 || m.area.bottom > 0 || m.area.left > 0) ? m.area : undefined;
        if (JSON.stringify(area) === JSON.stringify(device.cutout)) return;
        this.store.apply(update(this.store.project.peek(), { kind: 'device', deviceId }, { cutout: area }), undefined, { code: 'cutout', params: { name: device.name } });
        return;
      }
      case 'notice':
        if (m.deviceId !== deviceId) return;
        this.patch(deviceId, { notices: [...(this.devices.peek()[deviceId]?.notices ?? []).slice(-(NOTICES_KEPT - 1)), { code: m.code, params: m.params } as Notice] });
        return;
      case 'message':
      case 'variableOp':
        if (!this.live.peek().has(deviceId)) return;
        this.toLive(m, deviceId);
        this.rehearsal.bus.inject(m, deviceId);
        return;
      default:
        return;
    }
  }

  private async showReplica(deviceId: string, state: DeviceState): Promise<void> {
    const existing = this.replicas.peek().get(deviceId);
    if (existing) {
      existing.adopt(state);
      return;
    }
    if (!this.live.peek().has(deviceId)) return;
    const project = this.store.project.peek();
    const host = await ActorHost.start({
      project,
      sceneId: state.sceneId,
      deviceId,
      takeId: state.takeId,
      autoStart: false,
      clock: browserClock,
      transport: noTransport,
      storage: noStorage,
      files: this.files,
      state,
      replica: true,
      noSnapshot: true,
    });
    host.sounds.muted = true;
    host.setDrawing(false);
    if (this.replicas.peek().has(deviceId) || !this.live.peek().has(deviceId)) {
      void host.stop();
      return;
    }
    this.replicas.value = new Map([...this.replicas.peek(), [deviceId, host]]);
    const latest = this.states.get(deviceId);
    if (latest) host.adopt(latest.state);
  }

  private dropReplica(deviceId: string): void {
    const host = this.replicas.peek().get(deviceId);
    if (!host) return;
    void host.stop();
    this.states.delete(deviceId);
    const next = new Map(this.replicas.peek());
    next.delete(deviceId);
    this.replicas.value = next;
  }
}

/** For the panel: the latency to a device's session, in ms, or null. */
export function latencyMs(session: PeerSession | null): number | null {
  const e = session?.estimate.value;
  return e ? Math.max(1, Math.round(e.rttUs / 1000)) : null;
}

export type { ReadonlySignal };
