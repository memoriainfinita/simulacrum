// SPDX-License-Identifier: GPL-3.0-or-later
// Direct links without a QR (board AV): the offer and the answer go through
// the central as `signal` messages. Each operator opens one with every actor
// and with every operator paired before it, so if the central goes, the one
// that succeeds it is linked to all already. While the central lives these
// links stay idle (hello and the ping that keeps the clock estimate): the
// central is the only hub.
import { effect, signal, type ReadonlySignal } from '@preact/signals';
import type { Wire } from '@simulacrum/core';
import { browserClock } from '../ports/clock.ts';
import type { CentralLink } from './centralLink.ts';
import { decodeDescription } from './pairingCode.ts';
import { PeerSession, type Role } from './peer.ts';
import { answerOffer, createOffer, type PendingOffer } from './rtc.ts';

/** An offer not answered in this time is dropped and made again. */
const ANSWER_MS = 20_000;
/** A link that failed or closed is tried again after this. */
const RETRY_MS = 3_000;

export class Mesh {
  /** instanceId → the direct link with it, open. */
  readonly links = signal<ReadonlyMap<string, PeerSession>>(new Map());
  /** instanceId → the offer made to it; null while it is being made. */
  private readonly offers = new Map<string, PendingOffer | null>();
  private readonly answering = new Set<string>();
  private readonly linkListeners = new Set<(from: string, session: PeerSession, m: Wire) => void>();
  /** The instances this side opens links with. */
  private wanted = new Set<string>();
  private retry: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly stop: () => void;

  /** The instance that took over from the central and is this device's central now. */
  readonly followed = signal<string | null>(null);
  /** A takeover heard before this device knew the central had gone. */
  private readonly heard = signal<string | null>(null);
  private readonly stopFollow: () => void;

  constructor(
    private readonly central: CentralLink,
    private readonly self: string,
    private readonly role: Role,
    /** Operators in the order they paired, as the central last said. */
    private readonly order: ReadonlySignal<readonly string[]>,
  ) {
    this.stop = central.onMessage((m) => {
      if (m.type === 'signal' && m.to === self) void this.signal(m);
    });
    this.linkListeners.add((from, _session, m) => {
      if (m.type === 'takeover' && m.instanceId === from) this.heard.value = from;
    });
    this.stopFollow = effect(() => {
      const from = this.heard.value;
      if (from === null || this.central.current.value) return;
      if (this.successor() === from) {
        const session = this.release(from);
        if (session) {
          this.followed.value = from;
          this.central.use(session);
          // The new central sends again what this device may have missed meanwhile.
          session.send({ type: 'takeover', instanceId: this.self });
        }
      }
      this.heard.value = null;
    });
  }

  /**
   * Who succeeds the central as this device sees it (board AV): the first
   * operator in the order that is linked here, or this one.
   */
  successor(): string | null {
    const links = this.links.value;
    return this.order.value.find((id) => id === this.self || links.has(id)) ?? null;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.stopFollow();
    if (this.retry) clearTimeout(this.retry);
    for (const o of this.offers.values()) o?.cancel();
    this.offers.clear();
  }

  /** Links with these instances, opening the ones missing; it keeps trying while they stay wanted. */
  want(instances: Iterable<string>): void {
    this.wanted = new Set([...instances].filter((id) => id !== this.self));
    this.open();
  }

  private open(): void {
    if (this.disposed || !this.central.current.peek()) return;
    for (const id of this.wanted) {
      if (this.links.peek().has(id) || this.offers.has(id) || this.answering.has(id)) continue;
      void this.offer(id);
    }
  }

  private later(): void {
    if (this.retry || this.disposed) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.open();
    }, RETRY_MS);
  }

  /** What arrives over the direct links (the takeover), with the instance it comes from. */
  onLinkMessage(cb: (from: string, session: PeerSession, m: Wire) => void): () => void {
    this.linkListeners.add(cb);
    return () => this.linkListeners.delete(cb);
  }

  /** A link leaves the mesh, open, to be the central's (a takeover). */
  release(id: string): PeerSession | null {
    const session = this.links.peek().get(id) ?? null;
    if (!session) return null;
    const next = new Map(this.links.peek());
    next.delete(id);
    this.links.value = next;
    this.wanted.delete(id);
    return session;
  }

  private add(id: string, session: PeerSession): void {
    const next = new Map(this.links.peek());
    next.get(id)?.close();
    next.set(id, session);
    this.links.value = next;
    session.onMessage((m) => {
      if (this.links.peek().get(id) !== session) return;
      for (const l of this.linkListeners) l(id, session, m);
    });
    session.link.onClosed(() => {
      if (this.links.peek().get(id) !== session) return;
      const after = new Map(this.links.peek());
      after.delete(id);
      this.links.value = after;
      this.later();
    });
  }

  private async offer(to: string): Promise<void> {
    // Taken before the offer is made, so the lists changing meanwhile do not make a second one.
    this.offers.set(to, null);
    let pending: PendingOffer;
    try {
      pending = await createOffer();
    } catch {
      this.offers.delete(to);
      this.later();
      return;
    }
    if (this.disposed || this.offers.get(to) !== null) {
      pending.cancel();
      return;
    }
    this.offers.set(to, pending);
    setTimeout(() => {
      if (this.offers.get(to) !== pending) return;
      this.offers.delete(to);
      pending.cancel();
      this.open();
    }, ANSWER_MS);
    this.central.send({ type: 'signal', from: this.self, to, code: pending.code });
  }

  private async signal(m: Extract<Wire, { type: 'signal' }>): Promise<void> {
    const d = await decodeDescription(m.code);
    if (d.status !== 'ok') return;
    if (d.description.type === 'answer') {
      const pending = this.offers.get(m.from);
      if (!pending) return;
      this.offers.delete(m.from);
      try {
        this.add(m.from, new PeerSession(await pending.accept(d.description), this.role, browserClock));
      } catch {
        this.later();
      }
      return;
    }
    if (d.description.type !== 'offer' || this.answering.has(m.from)) return;
    this.answering.add(m.from);
    try {
      const pending = await answerOffer(d.description);
      this.central.send({ type: 'signal', from: this.self, to: m.from, code: pending.code });
      // Not opened in time: dropped (the other side offers again). Once open, it stays.
      const timer = setTimeout(() => pending.cancel(), ANSWER_MS);
      const link = await pending.link.finally(() => clearTimeout(timer));
      this.add(m.from, new PeerSession(link, this.role, browserClock));
    } catch {
      // The other side tries again.
    } finally {
      this.answering.delete(m.from);
    }
  }
}
