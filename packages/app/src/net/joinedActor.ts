// SPDX-License-Identifier: GPL-3.0-or-later
// A device joined as actor: the central's roster of the scene, the device it
// asks to be and the one it is (board AX), and what Preparar marked by hand
// (board AS), which travels to the operator later in the block.
import { computed, signal } from '@preact/signals';
import { deviceChoices, whoAmI, type DeviceChoice } from '@simulacrum/core';
import type { Roster } from './central.ts';
import { instanceId } from './identity.ts';
import type { PeerSession } from './peer.ts';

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
  readonly choices = computed<Record<string, DeviceChoice>>(() => {
    const r = this.roster.value;
    return r ? deviceChoices(r.devices.map((d) => d.id), r.assignments, new Set(r.alive), this.self) : {};
  });
  readonly device = computed<RosterDevice | null>(() => this.roster.value?.devices.find((d) => d.id === this.deviceId.value) ?? null);
  private readonly stop: () => void;

  constructor(readonly session: PeerSession) {
    this.stop = session.onMessage((m) => {
      if (m.type === 'roster') this.take(m);
    });
  }

  dispose(): void {
    this.stop();
  }

  ask(deviceId: string): void {
    this.asking.value = deviceId;
    this.refused.value = null;
    this.session.send({ type: 'assign', instanceId: this.self, deviceId });
  }

  mark(id: string, on: boolean): void {
    const next = new Set(this.marked.peek());
    if (on) next.add(id);
    else next.delete(id);
    this.marked.value = next;
  }

  private take(r: Roster): void {
    this.roster.value = r;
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
