// SPDX-License-Identifier: GPL-3.0-or-later
// A device joined as operator (boards E, R, AV): it holds the whole project,
// kept in this browser as a project of its own (the one it would edit if it
// took control), follows where the active scene stands from the central
// (`opState`), and sends what is done in its panel to the central, which does
// it. Changes this browser had to that project and never sent are kept as a
// copy before the received version goes over them.
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { loadProject, type Notice, type Project, type Value, type Wire } from '@simulacrum/core';
import type { OperatorRow, OperatorSource, Presence } from '../editor/OperatorPanel.tsx';
import { opfsHandle, opfsMediaStore, type MediaStore } from '../ports/mediaFiles.ts';
import { seizeProject, type ProjectLock } from '../ports/projectLock.ts';
import { duplicateProject, getMeta, readProjectJson } from '../ports/projects.ts';
import { saveProjectAndMeta } from '../ports/storage.ts';
import { hashBlob } from '../ports/sha256.ts';
import type { Roster } from './central.ts';
import { CentralLink } from './centralLink.ts';
import { instanceId } from './identity.ts';
import { Mesh } from './mesh.ts';
import type { Handoff } from './handoff.ts';
import type { TakePoint } from '../editor/rehearsal.ts';
import { PROJECT_PATH } from './delivery.ts';
import { readNetworkVersion, writeNetworkVersion } from './networkVersion.ts';
import { decodeChunk, FileReceiver, type FileSink } from './fileStream.ts';
import type { PeerSession } from './peer.ts';

type OpState = Extract<Wire, { type: 'opState' }>;

const NOTICES_KEPT = 30;

export class JoinedOperator {
  readonly central: CentralLink;
  readonly mesh: Mesh;
  readonly self = instanceId();
  readonly project = signal<Project | null>(null);
  readonly state = signal<OpState | null>(null);
  readonly roster = signal<Roster | null>(null);
  /** Operators in the order they paired (board AV). */
  readonly order = signal<readonly string[]>([]);
  readonly notices = signal<Readonly<Record<string, readonly Notice[]>>>({});
  /** A project coming in: bytes so far and of how many. */
  readonly receiving = signal<{ sent: number; total: number } | null>(null);
  /** This browser had changes to the project never sent: kept as this copy. */
  readonly copied = signal<{ id: string; name: string; central: string } | null>(null);
  readonly files = signal<MediaStore | null>(null);
  lock: ProjectLock | null = null;
  private transfer: { id: string; receiver: FileReceiver } | null = null;
  private projectHash: string | null = null;
  private seq = 0;
  private readonly stops: (() => void)[] = [];
  private readonly onChunk = (e: MessageEvent) => {
    if (!(e.data instanceof ArrayBuffer) || !this.transfer) return;
    const c = decodeChunk(e.data);
    if (c && c.header.t === this.transfer.id) this.transfer.receiver.take(c.header, c.bytes);
  };

  /** The central's clock against this page's, kept from its link: it goes on serving once the central is gone. */
  private offsetUs = 0;
  /** The central this device follows, or followed last. */
  private centralId: string | null = null;
  private lockEvents = { flush: async () => {}, lost: () => {} };
  /** What the central's absence shows here (board AV): take control, or wait for another to. */
  readonly takeover = computed<{ kind: 'none' } | { kind: 'canTakeOver' } | { kind: 'waiting'; name: string }>(() => {
    if (this.central.current.value || !this.project.value) return { kind: 'none' };
    const next = this.mesh.successor();
    if (next === null) return { kind: 'none' };
    if (next === this.self) return { kind: 'canTakeOver' };
    return { kind: 'waiting', name: this.mesh.links.value.get(next)?.remote.value?.name ?? next };
  });

  constructor(session: PeerSession) {
    this.central = new CentralLink(session);
    this.mesh = new Mesh(this.central, this.self, 'operator', this.order);
    this.stops.push(
      effect(() => {
        const s = this.central.current.value;
        const e = s?.estimate.value;
        if (e) this.offsetUs = e.offsetUs;
        const id = s?.remote.value?.instanceId;
        if (id) this.centralId = id;
      }),
      // The files channel of whichever session is the central now.
      effect(() => {
        const s = this.central.current.value;
        if (!s) return;
        s.link.files.addEventListener('message', this.onChunk);
        return () => {
          s.link.files.removeEventListener('message', this.onChunk);
          // What was coming in on that link does not go on.
          if (this.transfer) void this.transfer.receiver.abort();
        };
      }),
      // Linked to every actor and to the operators paired before this one, to succeed the central (board AV).
      effect(() => {
        const roster = this.roster.value;
        const order = this.order.value;
        if (!this.central.current.value || !roster) return;
        const alive = new Set(roster.alive);
        const before = order.slice(0, Math.max(0, order.indexOf(this.self)));
        this.mesh.want([...Object.values(roster.assignments), ...before].filter((id) => alive.has(id)));
      }),
      () => this.mesh.dispose(),
      this.central.onMessage((m) => this.receive(m)),
    );
  }

  dispose(): void {
    for (const s of this.stops) s();
    this.central.use(null);
    if (this.transfer) void this.transfer.receiver.abort();
  }

  /** Central time now, as this device has it from the link's estimate. */
  centralNow(): number {
    const e = this.central.current.peek()?.estimate.peek();
    return Math.round(performance.now() * 1000) + (e?.offsetUs ?? this.offsetUs);
  }

  /**
   * "Tomar el control" (board AV): this page becomes the central, with the
   * links, the project and the scene where the central left them; the editor
   * tells the devices once it listens. Null when this device is not the one to.
   */
  takeOver(): Handoff | null {
    const roster = this.roster.peek();
    const lock = this.lock;
    const project = this.project.peek();
    if (this.takeover.peek().kind !== 'canTakeOver' || !roster || !lock || !project) return null;
    const st = this.state.peek();
    const sessions = [...this.mesh.links.peek().keys()].flatMap((id) => {
      const s = this.mesh.release(id);
      return s ? [s] : [];
    });
    const point: TakePoint | null =
      st?.sceneId && project.scenes.some((s) => s.id === st.sceneId)
        ? { sceneId: st.sceneId, takeId: st.takeId, run: st.run, clock: { running: st.clock.running, baseUs: st.clock.baseUs, anchorUs: st.clock.anchorUs - this.offsetUs } }
        : null;
    const handoff: Handoff = {
      projectId: project.id,
      lock,
      bindLock: (events) => (this.lockEvents = events),
      sessions,
      assignments: roster.assignments,
      order: this.order.peek().filter((id) => id !== this.self),
      activeSceneId: st?.sceneId ?? null,
      point,
      inSimulation: st?.rows.filter((r) => r.presence === 'simulation').map((r) => r.deviceId) ?? [],
      formerCentral: this.centralId,
    };
    this.dispose();
    return handoff;
  }

  /** Scene time now, from the central's clock. */
  sceneNow(): number {
    const c = this.state.peek()?.clock;
    if (!c) return 0;
    return Math.max(0, c.running ? c.baseUs + (this.centralNow() - c.anchorUs) : c.baseUs);
  }

  clock(kind: 'start' | 'pause' | 'reset'): void {
    const st = this.state.peek();
    const command = kind === 'reset' ? { kind, run: st?.run ?? 0, takeId: st?.takeId ?? null } : { kind, atCentralUs: this.centralNow() };
    this.central.send({ type: 'clock', command });
  }

  private receive(m: Wire): void {
    switch (m.type) {
      case 'opState':
        this.state.value = m;
        return;
      case 'roster':
        this.roster.value = m;
        return;
      case 'operators':
        this.order.value = m.order;
        return;
      case 'notice': {
        const all = this.notices.peek();
        this.notices.value = { ...all, [m.deviceId]: [...(all[m.deviceId] ?? []).slice(-(NOTICES_KEPT - 1)), { code: m.code, params: m.params } as Notice] };
        return;
      }
      case 'push':
        void this.push(m);
        return;
      case 'pushCancel':
        if (this.transfer?.id === m.transferId) void this.transfer.receiver.abort();
        return;
      default:
        return;
    }
  }

  private async push(m: Extract<Wire, { type: 'push' }>): Promise<void> {
    if (this.transfer) await this.transfer.receiver.abort().catch(() => {});
    const store = opfsMediaStore(m.projectId);
    const need: string[] = [];
    for (const f of m.files) {
      if (f.path === PROJECT_PATH) {
        if (!m.changedOnly || f.hash !== this.projectHash) need.push(f.path);
      } else if (!m.changedOnly || !(await store.has(f.path).catch(() => false))) need.push(f.path);
    }
    const total = m.files.filter((f) => need.includes(f.path)).reduce((n, f) => n + f.bytes, 0);
    const text: { value: string | null } = { value: null };
    const receiver = new FileReceiver(m.transferId, need, this.sink(m.projectId, text), (sent) => (this.receiving.value = { sent, total }));
    const transfer = { id: m.transferId, receiver };
    this.transfer = transfer;
    this.receiving.value = { sent: 0, total };
    this.central.send({ type: 'pushNeed', transferId: m.transferId, need });
    let status: 'ok' | 'failed' = 'ok';
    try {
      await receiver.done;
      if (text.value !== null) await this.keep(m.projectId, text.value);
    } catch {
      status = 'failed';
    }
    if (this.transfer === transfer) {
      this.transfer = null;
      this.receiving.value = null;
    }
    if (status === 'ok' && !this.files.peek()) this.files.value = store;
    this.central.send({ type: 'pushDone', transferId: m.transferId, status });
  }

  /** The project file is read whole into memory; the media go to the project's files. */
  private sink(projectId: string, text: { value: string | null }): FileSink {
    return {
      open: async (path) => {
        if (path === PROJECT_PATH) {
          const parts: BlobPart[] = [];
          return {
            write: async (bytes) => void parts.push(bytes.slice() as Uint8Array<ArrayBuffer>),
            close: async () => void (text.value = await new Blob(parts).text()),
            abort: async () => {},
          };
        }
        const out = await (await opfsHandle('projects', projectId, path, true)).createWritable();
        return {
          write: (bytes) => out.write(bytes as Uint8Array<ArrayBuffer>),
          close: () => out.close(),
          abort: async () => {
            await out.abort().catch(() => {});
            await opfsMediaStore(projectId).remove(path).catch(() => {});
          },
        };
      },
    };
  }

  /**
   * Keeps the project received as this browser's: the first time, it takes
   * the project from any tab editing it here and keeps what that browser
   * changed and never sent as a copy.
   */
  private async keep(projectId: string, json: string): Promise<void> {
    const loaded = loadProject(JSON.parse(json) as unknown);
    if (loaded.status !== 'ok') throw new Error('unreadable');
    const hash = await hashBlob(new Blob([json]));
    if (!this.lock) {
      this.lock = await seizeProject(projectId, { flush: () => this.lockEvents.flush(), lost: () => this.lockEvents.lost() });
      const existing = await readProjectJson(projectId).catch(() => null);
      if (existing !== null) {
        const mine = await hashBlob(new Blob([JSON.stringify(existing)]));
        // Neither what this browser last received nor what arrives now: changes made here.
        if (mine !== hash && mine !== readNetworkVersion(projectId)) {
          const copyId = await duplicateProject(projectId);
          const meta = await getMeta(copyId);
          this.copied.value = { id: copyId, name: meta?.name ?? copyId, central: this.central.current.peek()?.remote.peek()?.name ?? '…' };
        }
      }
    }
    await saveProjectAndMeta(projectId, loaded.value);
    writeNetworkVersion(projectId, await hashBlob(new Blob([JSON.stringify(loaded.value)])));
    this.projectHash = hash;
    this.project.value = loaded.value;
  }

  /** Its panel, fed from the central. */
  source(): OperatorSource {
    const project = this.project;
    const state = this.state;
    const scene = computed(() => project.value?.scenes.find((s) => s.id === state.value?.sceneId) ?? null);
    const send = (m: Wire) => this.central.send(m);
    return {
      scene: computed(() => (scene.value ? { id: scene.value.id, name: scene.value.name } : null)),
      rehearsal: computed(() => state.value?.rehearsal === true),
      take: computed(() => {
        const take = scene.value?.takes.find((x) => x.id === state.value?.takeId) ?? null;
        return take ? { name: take.name, notes: take.notes ?? '' } : null;
      }),
      // What the central counts is not told here; with a scene, the panel does not ask.
      linkedActors: computed(() => state.value?.rows.filter((r) => r.presence !== 'offline').length ?? 0),
      stopClock: () => this.clock('pause'),
      scenes: computed(() => project.value?.scenes.map((s) => ({ id: s.id, name: s.name })) ?? []),
      canActivate: computed(() => this.central.current.value !== null && !(state.value?.clock.running ?? false)),
      activate: (sceneId) => send({ type: 'activate', sceneId }),
      rows: computed<OperatorRow[]>(() => {
        const s = scene.value;
        const p = project.value;
        const st = state.value;
        if (!s || !p || !st) return [];
        const notices = this.notices.value;
        return st.rows.map((r) => {
          const part = s.participants.find((x) => x.deviceId === r.deviceId);
          return {
            id: r.deviceId,
            name: p.devices.find((d) => d.id === r.deviceId)?.name ?? r.deviceId,
            presence: r.presence as Presence,
            screen: r.screenId ? (part?.screens.find((x) => x.id === r.screenId)?.name ?? null) : null,
            screenId: r.screenId,
            battery: r.battery,
            charging: r.charging,
            latencyMs: r.latencyMs,
            notices: notices[r.deviceId] ?? [],
            checks: r.checks ?? null,
            shoot: r.shoot ?? null,
            real: r.presence !== 'offline',
            simulated: r.presence === 'offline' && st.open === true,
          };
        });
      }),
      commands: computed(() => scene.value?.commands ?? []),
      messages: computed(() => scene.value?.messages ?? []),
      resend: (deviceId, messageId) => send({ type: 'resend', deviceId, messageId }),
      variables: computed(() => {
        const s = scene.value;
        const values = state.value?.values ?? {};
        return s ? s.variables.filter((v) => v.showInOperator).map((def) => ({ def, value: values[def.id] ?? def.initial })) : [];
      }),
      setSimulation: (deviceId, on) => send({ type: 'simulation', deviceId, on }),
      restartTake: (deviceId) => send({ type: 'restartTake', deviceId }),
      fire: (deviceId, commandId) => send({ type: 'command', deviceId, commandId }),
      setShoot: (deviceId, patch) => send({ type: 'shoot', deviceId, ...patch }),
      showSlate: (deviceId) => send({ type: 'slateNow', deviceId }),
      calibrate: (deviceId) => send({ type: 'calibrate', deviceId }),
      // The central writes it as its own operator's: these fields are only the request.
      setVariable: (variableId: string, value: Value) =>
        send({ type: 'variableOp', op: { variableId, deviceId: 'operator', atUs: this.centralNow(), seq: ++this.seq, run: state.peek()?.run ?? 0, kind: 'set', value } }),
    };
  }
}

export type { ReadonlySignal };
