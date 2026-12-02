// SPDX-License-Identifier: GPL-3.0-or-later
// One open link seen from this device: who is at the other end (its hello),
// whether its version can read our projects, and the clock between us by
// ping-pong (round trip shown in the lists; offset used by the scene clock).
import { computed, signal } from '@preact/signals';
import { compatibility, estimateOffset, type Clock, type Compatibility, type OffsetEstimate, type PingSample, type Wire } from '@simulacrum/core';
import { settings } from '../settings.ts';
import { APP_VERSION, defaultDeviceName, FORMAT_VERSION, instanceId } from './identity.ts';
import type { PeerLink } from './rtc.ts';
import { everySecond } from './ticker.ts';

export type Role = 'central' | 'operator' | 'actor';
export type Hello = Extract<Wire, { type: 'hello' }>;

const PING_EVERY_TICKS = 2;
const SAMPLES_KEPT = 30;
/**
 * Silence after which the other end is taken for gone. The browser's own
 * detection (ICE consent) takes 30 s or more in Firefox when a page closes.
 */
export const SILENT_US = 10_000_000;
/**
 * With "Recuperar conexión si es posible" (board W): a short cut of the wifi
 * leaves the link silent longer before it is taken for gone, so the browser
 * can bring it back (ICE) without pairing again.
 */
export const RECOVER_SILENT_US = 30_000_000;

export const silentUs = (): number => (settings.peek().recoverConnection ? RECOVER_SILENT_US : SILENT_US);

export function localName(): string {
  return settings.peek().deviceName || defaultDeviceName();
}

export function helloOf(role: Role): Hello {
  return { type: 'hello', instanceId: instanceId(), name: localName(), appVersion: APP_VERSION, formatVersion: FORMAT_VERSION, role };
}

let sessions = 0;

export class PeerSession {
  /** For lists: stays the same while the link lives. */
  readonly id = ++sessions;
  readonly remote = signal<Hello | null>(null);
  /** remote clock = local clock + offsetUs */
  readonly estimate = signal<OffsetEstimate | null>(null);
  readonly compat = computed<Compatibility | null>(() => {
    const r = this.remote.value;
    return r ? compatibility({ appVersion: APP_VERSION, formatVersion: FORMAT_VERSION }, r) : null;
  });
  private samples: PingSample[] = [];
  private stopTicking: (() => void) | null;
  private ticks = 0;
  private heard: number;
  private unsubscribe: () => void;
  private listeners = new Set<(m: Wire) => void>();

  constructor(
    readonly link: PeerLink,
    role: Role,
    private clock: Clock,
  ) {
    this.heard = clock.monotonic();
    this.unsubscribe = link.transport.onReceive((m) => this.receive(m));
    link.transport.send(helloOf(role));
    this.ping();
    this.stopTicking = everySecond(() => this.tick());
    link.onClosed(() => this.stopPinging());
  }

  private tick() {
    if (this.clock.monotonic() - this.heard > silentUs()) {
      this.link.close();
      return;
    }
    if (++this.ticks % PING_EVERY_TICKS === 0) this.ping();
  }

  get open() {
    return this.link.open;
  }

  send(message: Wire): void {
    this.link.transport.send(message);
  }

  /** Messages other than the hello and the clock, for the layers above. */
  onMessage(cb: (m: Wire) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close(): void {
    this.stopPinging();
    this.unsubscribe();
    this.link.close();
  }

  private stopPinging() {
    this.stopTicking?.();
    this.stopTicking = null;
  }

  private ping() {
    this.send({ type: 'ping', t0: this.clock.monotonic() });
  }

  private receive(m: Wire) {
    this.heard = this.clock.monotonic();
    if (m.type === 'hello') {
      this.remote.value = m;
      return;
    }
    if (m.type === 'ping') {
      const t1 = this.clock.monotonic();
      this.send({ type: 'pong', t0: m.t0, t1, t2: this.clock.monotonic() });
      return;
    }
    if (m.type === 'pong') {
      this.samples.push({ t0: m.t0, t1: m.t1, t2: m.t2, t3: this.clock.monotonic() });
      if (this.samples.length > SAMPLES_KEPT) this.samples.shift();
      this.estimate.value = estimateOffset(this.samples);
      return;
    }
    for (const cb of this.listeners) cb(m);
  }
}
