// SPDX-License-Identifier: GPL-3.0-or-later
// The central device's network (board F): one offer at a time for the next
// device to join, and the devices paired so far. A used offer is replaced at
// once, so the QR on screen always works for the next one. Each linked device
// gets the roster of the scene (board AX): its devices and who holds each;
// an actor asks for one with `assign`, and every device gets the new roster.
import { listenLocalAnswers } from './localPair.ts';
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { requestAssign, type Assignments, type Project, type Scene, type Wire } from '@simulacrum/core';
import { browserClock } from '../ports/clock.ts';
import { decodeDescription, joinUrl } from './pairingCode.ts';
import { PeerSession } from './peer.ts';
import { createOffer, LinkFailed, type LinkError, type PendingOffer } from './rtc.ts';
import { Reserves } from './rejoin.ts';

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
  private readonly pending = signal<PendingOffer | null>(null);
  /** A device that read the offer on screen has reached this central (checks arrived); only a Chrome central sees it before the answer. */
  readonly contact = computed(() => this.pending.value?.contact.value ?? false);
  private making: Promise<void> | null = null;
  private stopSending: (() => void) | null = null;
  private orderSender: (() => void) | null = null;
  /** Operators' instances in the order they paired: the first one alive succeeds this central (board AV). */
  readonly operatorOrder = signal<readonly string[]>([]);
  /** The central this one took over from, if it did. */
  readonly formerCentral = signal<string | null>(null);

  /** A standby connection per actor, so one whose page closes comes back without a QR (net/rejoin.ts). */
  readonly reserves = new Reserves((session) => this.adopt(session));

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
    if (this.pending.peek() || this.making) return this.making ?? Promise.resolve();
    this.offer.value = { status: 'making' };
    this.making = createOffer().then(
      (p) => {
        this.pending.value = p;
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
    const pending = this.pending.peek();
    if (!pending) return { status: 'failed', reason: 'cancelled' };
    this.pending.value = null;
    this.connecting.value++;
    void this.ensureOffer();
    try {
      const link = await pending.accept(decoded.description);
      const session = new PeerSession(link, 'central', browserClock);
      this.adopt(session);
      return { status: 'ok', session };
    } catch (e) {
      return { status: 'failed', reason: e instanceof LinkFailed ? e.reason : 'unreachable' };
    } finally {
      this.connecting.value--;
    }
  }

  /**
   * A linked session becomes one of this central's: a device paired here, or,
   * after a takeover, one this device had opened as operator (board AV).
   */
  /** Taking over (board AV): who held each device and the operators' order, as the central that went had them. */
  seed(assignments: Assignments, order: readonly string[], formerCentral: string | null): void {
    this.assignments.value = { ...assignments };
    this.operatorOrder.value = [...order];
    this.formerCentral.value = formerCentral;
  }

  adopt(session: PeerSession): void {
    if (this.peers.peek().includes(session)) return;
    session.onMessage((m) => this.receive(session, m));
    this.peers.value = [...this.peers.value, session];
    session.link.onClosed(() => (this.peers.value = this.peers.value.filter((s) => s !== session)));
    this.follow(session);
  }

  close(): void {
    this.pending.peek()?.cancel();
    this.pending.value = null;
    this.reserves.close();
    for (const s of this.peers.value) s.close();
    this.peers.value = [];
  }

  /** Signalling between two linked instances: only from the one that sends it, only to one linked now. */
  private relay(session: PeerSession, m: Extract<Wire, { type: 'signal' }>): void {
    if (session.remote.peek()?.instanceId !== m.from) return;
    const to = this.peers.peek().find((s) => s.open.peek() && s.remote.peek()?.instanceId === m.to);
    to?.send(m);
  }

  /** The operators in the order they paired, kept while they are gone; everyone linked learns it. */
  private follow(session: PeerSession): void {
    let reserved = false;
    effect(() => {
      const r = session.remote.value;
      if (r?.role === 'actor' && !reserved) {
        reserved = true;
        void this.reserves.offerTo(session, r.instanceId);
      }
      if (r?.role === 'operator' && !this.operatorOrder.peek().includes(r.instanceId)) this.operatorOrder.value = [...this.operatorOrder.peek(), r.instanceId];
    });
    this.orderSender ??= effect(() => {
      const order = this.operatorOrder.value;
      for (const p of this.peers.value) if (p.open.value && p.remote.value) p.send({ type: 'operators', order: [...order] });
    });
  }

  private sendRoster(session: PeerSession, roster: Roster, text: string): void {
    this.sent.set(session, text);
    session.send(roster);
  }

  private receive(session: PeerSession, m: Wire): void {
    if (m.type === 'signal') return this.relay(session, m);
    // A device follows this central after a takeover (board AV): the roster and the order again.
    if (m.type === 'takeover') {
      if (m.instanceId !== session.remote.peek()?.instanceId) return;
      const roster = this.roster.peek();
      if (roster) this.sendRoster(session, roster, this.rosterText.peek());
      session.send({ type: 'operators', order: [...this.operatorOrder.peek()] });
      return;
    }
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
    devices: devices.map((d) => ({ id: d.id, name: d.name, type: d.type, profile: { width: d.profile.width, height: d.profile.height, orientation: d.profile.orientation }, ...(d.calibration ? { calibration: d.calibration } : {}) })),
  };
}

let central: CentralNet | null = null;

/** One per page: the editor is the central while it is open. */
export function centralNet(): CentralNet {
  if (!central) {
    central = new CentralNet(new URL('./', location.href).href);
    // Output windows of this browser answer without a QR (board AI).
    listenLocalAnswers(central);
  }
  return central;
}
