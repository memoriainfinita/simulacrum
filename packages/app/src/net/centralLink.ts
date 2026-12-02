// SPDX-License-Identifier: GPL-3.0-or-later
// The link of a joined device with its central, which can change under it
// (board AV): lost when the central stops answering, then another one, after
// a takeover or Reemparejar. What listens to it stays subscribed across the
// change; the simulation goes on meanwhile, on its own flow.
import { signal } from '@preact/signals';
import type { Wire } from '@simulacrum/core';
import type { PeerSession } from './peer.ts';

export class CentralLink {
  /** The session with the central now; null while there is none. */
  readonly current = signal<PeerSession | null>(null);
  private readonly listeners = new Set<(m: Wire) => void>();
  private release: () => void = () => {};

  constructor(session: PeerSession | null) {
    this.use(session);
  }

  /** Another session is the central from now on (or none). */
  use(session: PeerSession | null): void {
    this.release();
    this.release = () => {};
    if (session && !session.open.peek()) session = null;
    this.current.value = session;
    if (!session) return;
    const off = session.onMessage((m) => {
      for (const l of this.listeners) l(m);
    });
    const offClosed = session.link.onClosed(() => {
      if (this.current.peek() === session) this.use(null);
    });
    this.release = () => {
      off();
      offClosed();
    };
  }

  send(m: Wire): void {
    this.current.peek()?.send(m);
  }

  onMessage(cb: (m: Wire) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
