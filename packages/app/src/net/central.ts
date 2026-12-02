// SPDX-License-Identifier: GPL-3.0-or-later
// The central device's network (board F): one offer at a time for the next
// device to join, and the devices paired so far. A used offer is replaced at
// once, so the QR on screen always works for the next one.
import { signal } from '@preact/signals';
import { browserClock } from '../ports/clock.ts';
import { decodeDescription, joinUrl } from './pairingCode.ts';
import { PeerSession } from './peer.ts';
import { createOffer, LinkFailed, type LinkError, type PendingOffer } from './rtc.ts';

export type OfferState = { status: 'making' } | { status: 'ready'; code: string; url: string } | { status: 'failed'; reason: LinkError };

export type AcceptResult = { status: 'ok'; session: PeerSession } | { status: 'invalid' } | { status: 'newer' } | { status: 'notAnswer' } | { status: 'failed'; reason: LinkError };

export class CentralNet {
  readonly offer = signal<OfferState>({ status: 'making' });
  readonly peers = signal<PeerSession[]>([]);
  /** Answers being tried: shown as "Dispositivo nuevo" while the link opens. */
  readonly connecting = signal(0);
  private pending: PendingOffer | null = null;
  private making: Promise<void> | null = null;

  constructor(private appUrl: string) {}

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
}

let central: CentralNet | null = null;

/** One per page: the editor is the central while it is open. */
export function centralNet(): CentralNet {
  central ??= new CentralNet(new URL('./', location.href).href);
  return central;
}
