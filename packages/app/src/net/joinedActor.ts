// SPDX-License-Identifier: GPL-3.0-or-later
// A device joined as actor: the central's roster of the scene, the device it
// asks to be and the one it is (board AX), and what Preparar marked by hand
// (board AS), which travels to the operator later in the block.
import { computed, effect, signal } from '@preact/signals';
import { deviceChoices, whoAmI, type DeviceChoice, type Wire } from '@simulacrum/core';
import type { Roster } from './central.ts';
import { decodeChunk, FileReceiver } from './fileStream.ts';
import { ReceivedProject } from './received.ts';
import { instanceId } from './identity.ts';
import { PeerSession } from './peer.ts';
import type { PeerLink } from './rtc.ts';
import { browserClock } from '../ports/clock.ts';
import { CentralLink } from './centralLink.ts';
import { Mesh } from './mesh.ts';

export type RosterDevice = Roster['devices'][number];

export class JoinedActor {
  readonly roster = signal<Roster | null>(null);
  /** The device this one is, once the central says so. */
  readonly deviceId = signal<string | null>(null);
  /** Asked, without an answer yet. */
  readonly asking = signal<string | null>(null);
  /** The last one asked and refused: another device took it first. */
  readonly refused = signal<string | null>(null);
  /** It was this device until another took its place. */
  readonly replaced = signal(false);
  /** "Antes de rodar", marked by hand. */
  readonly marked = signal<ReadonlySet<string>>(new Set());
  readonly self = instanceId();
  /** The operator starts the clock. */
  readonly solo = false;
  readonly choices = computed<Record<string, DeviceChoice>>(() => {
    const r = this.roster.value;
    return r ? deviceChoices(r.devices.map((d) => d.id), r.assignments, new Set(r.alive), this.self) : {};
  });
  private known = new Map<string, RosterDevice>();
  /** The device this one is; kept when the roster moves to a scene it is not in (it rests there). */
  readonly device = computed<RosterDevice | null>(() => {
    const id = this.deviceId.value;
    const found = this.roster.value?.devices.find((d) => d.id === id);
    if (found) this.known.set(found.id, found);
    return found ?? (id !== null ? (this.known.get(id) ?? null) : null);
  });
  /** The scene the central made active (board BB). */
  readonly active = signal<{ sceneId: string; name: string; deviceIds: readonly string[] } | null>(null);
  /** This device plays the active scene (else it rests), and holds it. */
  readonly plays = computed(() => {
    const a = this.active.value;
    const id = this.deviceId.value;
    return a !== null && id !== null && a.deviceIds.includes(id);
  });
  readonly ready = computed(() => {
    const a = this.active.value;
    if (!a || this.deviceId.value === null) return false;
    return !this.plays.value || this.held.value[a.sceneId] !== undefined;
  });
  /** sceneId → hash of the part this device holds of the roster's project. */
  readonly held = signal<Record<string, string>>({});
  /** A transfer coming in: bytes so far and of how many. */
  readonly receiving = signal<{ sent: number; total: number } | null>(null);
  /** The simulation's clock runs: nothing is taken in and the scene does not change. */
  readonly clockRunning = signal(false);
  /** The central asked this device to look for a new version. */
  readonly updateAsked = signal(false);
  /** Bumped when a scene arrives, so a simulation waiting at rest picks it up. */
  readonly arrivals = signal(0);
  /** The operator's Activar or Desactivar for this device. */
  readonly asked = signal<{ on: boolean; n: number } | null>(null);
  private received: ReceivedProject | null = null;
  private transfer: { id: string; receiver: FileReceiver } | null = null;
  private readonly stop: () => void;
  private readonly onChunk = (e: MessageEvent) => {
    if (!(e.data instanceof ArrayBuffer) || !this.transfer) return;
    const c = decodeChunk(e.data);
    if (c && c.header.t === this.transfer.id) this.transfer.receiver.take(c.header, c.bytes);
  };

  /** The link with the central; it can be lost and come back as another session (board AV). */
  readonly central: CentralLink;
  readonly mesh: Mesh;
  /** Operators in the order they paired: the first one linked here may take over (board AV). */
  readonly order = signal<readonly string[]>([]);
  /** The last state Preparar reported; null in the simulation. */
  private reported: 'preparing' | 'ready' | null = null;

  constructor(session: PeerSession) {
    this.central = new CentralLink(session);
    // Operators open their own link with this device through the central (board AV).
    this.mesh = new Mesh(this.central, this.self, 'actor', this.order);
    // Another central (a takeover): it learns what this device holds and where it is.
    let first: PeerSession | null = session;
    const offAgain = effect(() => {
      const s = this.central.current.value;
      if (!s || s === first) return;
      first = s;
      const r = this.roster.peek();
      if (r) void this.tellHeld(r.projectId);
      if (this.reported) this.report(this.reported);
    });
    const offMessages = this.central.onMessage((m) => {
      if (m.type === 'roster') this.take(m);
      else if (m.type === 'operators') this.order.value = m.order;
      else if (m.type === 'activateScene') {
        if (!this.clockRunning.peek()) this.active.value = { sceneId: m.sceneId, name: m.name, deviceIds: m.deviceIds };
      } else if (m.type === 'push') void this.push(m);
      else if (m.type === 'pushCancel') {
        if (this.transfer?.id === m.transferId) void this.transfer.receiver.abort();
      } else if (m.type === 'updateApp') this.updateAsked.value = true;
      else if (m.type === 'simulation') {
        if (m.deviceId === this.deviceId.peek()) this.asked.value = { on: m.on, n: (this.asked.peek()?.n ?? 0) + 1 };
      }
    });
    // The files channel of whichever session is the central now.
    const offFiles = effect(() => {
      const s = this.central.current.value;
      if (!s) return;
      s.link.files.addEventListener('message', this.onChunk);
      return () => s.link.files.removeEventListener('message', this.onChunk);
    });
    this.stop = () => {
      offMessages();
      offFiles();
      offAgain();
      this.mesh.dispose();
    };
  }

  dispose(): void {
    this.stop();
    this.central.use(null);
    if (this.transfer) void this.transfer.receiver.abort();
  }

  /** The store of the roster's project, for the simulation. */
  project(): ReceivedProject | null {
    return this.received;
  }

  private async open(projectId: string): Promise<ReceivedProject> {
    if (this.received?.projectId !== projectId) {
      this.received = new ReceivedProject(projectId);
      this.held.value = {};
    }
    const r = this.received;
    await r.load();
    return r;
  }

  private async tellHeld(projectId: string) {
    const r = await this.open(projectId);
    if (this.received !== r) return;
    this.held.value = r.scenes();
    this.central.send({ type: 'held', projectId, scenes: this.held.peek() });
  }

  private async push(m: Extract<Wire, { type: 'push' }>) {
    if (this.clockRunning.peek()) {
      this.central.send({ type: 'pushDone', transferId: m.transferId, status: 'refused' });
      return;
    }
    if (this.transfer) await this.transfer.receiver.abort().catch(() => {});
    const r = await this.open(m.projectId);
    const need = r.need(m.files, m.changedOnly);
    const hashes = new Map(m.files.map((f) => [f.path, f.hash]));
    const total = m.files.filter((f) => need.includes(f.path)).reduce((n, f) => n + f.bytes, 0);
    const receiver = new FileReceiver(m.transferId, need, r.sink(hashes), (sent) => (this.receiving.value = { sent, total }));
    const transfer = { id: m.transferId, receiver };
    this.transfer = transfer;
    this.receiving.value = { sent: 0, total };
    this.central.send({ type: 'pushNeed', transferId: m.transferId, need });
    // The browser tests read which files travelled.
    if (import.meta.env.DEV) ((globalThis as { simNeeds?: string[][] }).simNeeds ??= []).push(need);
    let status: 'ok' | 'failed' = 'ok';
    try {
      await receiver.done;
    } catch {
      status = 'failed';
    }
    await r.saveManifest().catch(() => (status = 'failed'));
    if (this.transfer === transfer) {
      this.transfer = null;
      this.receiving.value = null;
    }
    this.central.send({ type: 'pushDone', transferId: m.transferId, status });
    this.held.value = r.scenes();
    this.central.send({ type: 'held', projectId: m.projectId, scenes: this.held.peek() });
    this.arrivals.value++;
  }

  /** "Reemparejar" (board AV): the central again, as the same device; what was missed comes as on a takeover. */
  rejoin(link: PeerLink): void {
    this.central.use(new PeerSession(link, 'actor', browserClock));
  }

  report(state: 'preparing' | 'ready' | null): void {
    this.reported = state;
    const deviceId = this.deviceId.peek();
    if (deviceId && state) this.central.send({ type: 'status', deviceId, state, screenId: null, battery: null, charging: null });
  }

  ask(deviceId: string): void {
    this.asking.value = deviceId;
    this.refused.value = null;
    this.central.send({ type: 'assign', instanceId: this.self, deviceId });
  }

  mark(id: string, on: boolean): void {
    const next = new Set(this.marked.peek());
    if (on) next.add(id);
    else next.delete(id);
    this.marked.value = next;
  }

  private take(r: Roster): void {
    const before = this.roster.peek();
    this.roster.value = r;
    if (before?.projectId !== r.projectId) void this.tellHeld(r.projectId);
    const who = whoAmI(r.assignments, this.self, this.deviceId.peek());
    const asking = this.asking.peek();
    if (who && 'deviceId' in who) {
      this.deviceId.value = who.deviceId;
      this.replaced.value = false;
      if (asking === who.deviceId) this.asking.value = null;
      return;
    }
    if (who && 'replaced' in who) this.replaced.value = true;
    this.deviceId.value = null;
    // The roster that answers the request without giving the device: someone else holds it.
    if (asking !== null && r.answering === asking) {
      this.asking.value = null;
      this.refused.value = asking;
    }
  }
}
