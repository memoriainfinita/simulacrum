// SPDX-License-Identifier: GPL-3.0-or-later
// The central device's network (board F): one offer at a time for the next
// device to join, and the devices paired so far. A used offer is replaced at
// once, so the QR on screen always works for the next one. Each linked device
// gets the roster of the scene (board AX): its devices and who holds each;
// an actor asks for one with `assign`, and every device gets the new roster.
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { requestAssign, type Assignments, type Project, type Scene, type Wire } from '@simulacrum/core';
import { browserClock } from '../ports/clock.ts';
import { decodeDescription, joinUrl } from './pairingCode.ts';
import { PeerSession } from './peer.ts';
import { createOffer, LinkFailed, type LinkError, type PendingOffer } from './rtc.ts';

export type OfferState = { status: 'making' } | { status: 'ready'; code: string; url: string } | { status: 'failed'; reason: LinkError };

export type AcceptResult = { status: 'ok'; session: PeerSession } | { status: 'invalid' } | { status: 'newer' } | { status: 'notAnswer' } | { status: 'failed'; reason: LinkError };

export type Roster = Extract<Wire, { type: 'roster' }>;
/** What the editor gives: the project and the scene the devices join. */
export type RosterSource = Pick<Roster, 'projectId' | 'scene' | 'devices'>;

export class CentralNet {
  readonly offer = signal<OfferState>({ status: 'making' });
  readonly peers = signal<PeerSession[]>([]);
  /** Answers being tried: shown as "Dispositivo nuevo" while the link opens. */
  readonly connecting = signal(0);
  /** deviceId → instanceId, for the project being edited; kept while a device is gone, so another can replace it. */
  readonly assignments = signal<Assignments>({});
  private readonly source = signal<RosterSource | null>(null);
  /** Instances linked now. */
  readonly alive = computed(() => new Set(this.peers.value.filter((p) => p.open.value).flatMap((p) => (p.remote.value ? [p.remote.value.instanceId] : []))));
  readonly roster = computed<Roster | null>(() => {
    const s = this.source.value;
    if (!s) return null;
    return { type: 'roster', ...s, assignments: this.assignments.value, alive: [...this.alive.value].sort() };
  });
  private readonly rosterText = computed(() => JSON.stringify(this.roster.value));
  private readonly sent = new WeakMap<PeerSession, string>();
  private pending: PendingOffer | null = null;
  private making: Promise<void> | null = null;
  private stopSending: (() => void) | null = null;

  constructor(private appUrl: string) {}

  /** The editor tells what the devices join; assignments belong to one project. */
  attach(source: ReadonlySignal<RosterSource>): () => void {
    const stop = effect(() => {
      const next = source.value;
      const before = this.source.peek();
      if (before && before.projectId !== next.projectId) this.assignments.value = {};
      if (JSON.stringify(before) !== JSON.stringify(next)) this.source.value = next;
    });
    this.stopSending ??= effect(() => {
      const text = this.rosterText.value;
      const roster = this.roster.peek();
      if (!roster) return;
      for (const p of this.peers.value) if (p.remote.value && p.open.value && this.sent.get(p) !== text) this.sendRoster(p, roster, text);
    });
    return () => {
      stop();
      this.stopSending?.();
      this.stopSending = null;
      this.source.value = null;
    };
  }

  /** The project device a linked instance plays, if any. */
  deviceOf(instanceId: string): { id: string; name: string } | null {
    const entry = Object.entries(this.assignments.value).find(([, i]) => i === instanceId);
    if (!entry) return null;
    const d = this.source.value?.devices.find((x) => x.id === entry[0]);
    return d ? { id: d.id, name: d.name } : null;
  }

  /** Makes sure there is an offer on screen. */
  ensureOffer(): Promise<void> {
    if (this.pending || this.making) return this.making ?? Promise.resolve();
    this.offer.value = { status: 'making' };
    this.making = createOffer().then(
      (p) => {
        this.pending = p;
        this.offer.value = { status: 'ready', code: p.code, url: joinUrl(this.appUrl, p.code) };
      },
      (e: unknown) => {
        this.offer.value = { status: 'failed', reason: e instanceof LinkFailed ? e.reason : 'noNetwork' };
      },
    );
    return this.making.finally(() => (this.making = null));
  }

  /** Takes an answer read from the joining device; the offer it answered is used up. */
  async accept(answerText: string): Promise<AcceptResult> {
    const decoded = await decodeDescription(answerText);
    if (decoded.status !== 'ok') return decoded;
    if (decoded.description.type !== 'answer') return { status: 'notAnswer' };
    const pending = this.pending;
    if (!pending) return { status: 'failed', reason: 'cancelled' };
    this.pending = null;
    this.connecting.value++;
    void this.ensureOffer();
    try {
      const link = await pending.accept(decoded.description);
      const session = new PeerSession(link, 'central', browserClock);
      session.onMessage((m) => this.receive(session, m));
      this.peers.value = [...this.peers.value, session];
      link.onClosed(() => (this.peers.value = this.peers.value.filter((s) => s !== session)));
      return { status: 'ok', session };
    } catch (e) {
      return { status: 'failed', reason: e instanceof LinkFailed ? e.reason : 'unreachable' };
    } finally {
      this.connecting.value--;
    }
  }

  close(): void {
    this.pending?.cancel();
    this.pending = null;
    for (const s of this.peers.value) s.close();
    this.peers.value = [];
  }

  private sendRoster(session: PeerSession, roster: Roster, text: string): void {
    this.sent.set(session, text);
    session.send(roster);
  }

  private receive(session: PeerSession, m: Wire): void {
    if (m.type !== 'assign') return;
    const remote = session.remote.peek();
    const source = this.source.peek();
    // Only an actor asks, only for itself, and only for a device of the scene.
    if (remote && remote.role === 'actor' && m.instanceId === remote.instanceId && source?.devices.some((d) => d.id === m.deviceId)) {
      const r = requestAssign(this.assignments.peek(), this.alive.peek(), m.deviceId, m.instanceId);
      if (r.status === 'ok') this.assignments.value = r.assignments;
    }
    // Taken or not, the one who asked gets the roster again, marked as the answer: it says who holds what.
    const roster = this.roster.peek();
    if (roster) this.sendRoster(session, { ...roster, answering: m.deviceId }, this.rosterText.peek());
  }
}

/** The devices of a scene, as a joining actor chooses among them. */
export function rosterSource(project: Project, scene: Scene): RosterSource {
  const devices = scene.participants.flatMap((p) => project.devices.filter((d) => d.id === p.deviceId));
  return {
    projectId: project.id,
    scene: { id: scene.id, name: scene.name },
    devices: devices.map((d) => ({ id: d.id, name: d.name, type: d.type, profile: { width: d.profile.width, height: d.profile.height, orientation: d.profile.orientation } })),
  };
}

let central: CentralNet | null = null;

/** One per page: the editor is the central while it is open. */
export function centralNet(): CentralNet {
  central ??= new CentralNet(new URL('./', location.href).href);
  return central;
}
