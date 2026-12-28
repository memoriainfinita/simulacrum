// SPDX-License-Identifier: GPL-3.0-or-later
// The central's side of the operators joined from other devices (boards E, R,
// AV): each gets the whole project (and it again a moment after each edit),
// where the active scene stands and each of its devices (`opState`), and the
// devices' notices; what it does from its panel (Iniciar, Parar, Reiniciar,
// the active scene, Entrar o Salir, Reiniciar toma, Disparar, a variable)
// arrives here and is done as if done in this editor's panel. One authority:
// the operators hold their own links with the devices only to succeed the
// central (board AV), not to drive them meanwhile.
import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import type { Project, Wire } from '@simulacrum/core';
import type { OperatorSource } from '../editor/OperatorPanel.tsx';
import type { Rehearsal } from '../editor/rehearsal.ts';
import type { CentralNet } from './central.ts';
import type { Deliveries } from './delivery.ts';
import type { PeerSession } from './peer.ts';

type OpState = Extract<Wire, { type: 'opState' }>;

/** After an edit, the project goes to the operators once the edits stop for this long. */
const PROJECT_AFTER_MS = 1500;
/** The values of the variables are read on this beat. */
const VALUES_EVERY_MS = 500;

export class OperatorFeed {
  private readonly stops: (() => void)[] = [];
  private readonly seen = new WeakSet<PeerSession>();
  /** Operators whose project is out of date, and the ones being sent it now. */
  private readonly stale = new Set<PeerSession>();
  private readonly sending = new Set<PeerSession>();
  private readonly lastState = new WeakMap<PeerSession, string>();
  private readonly tick = signal(0);
  readonly state: ReadonlySignal<OpState>;

  constructor(
    private readonly net: CentralNet,
    private readonly deliveries: Deliveries,
    private readonly rehearsal: Rehearsal,
    project: ReadonlySignal<Project>,
    private readonly source: (tick: ReadonlySignal<number>) => OperatorSource,
  ) {
    const src = source(this.tick);
    this.state = computed<OpState>(() => {
      const clock = rehearsal.clock.value;
      const scene = src.scene.value;
      const point = rehearsal.point();
      return {
        type: 'opState',
        sceneId: scene?.id ?? null,
        takeId: point.takeId,
        run: point.run,
        clock: { running: clock.running, baseUs: clock.baseUs, anchorUs: clock.anchorUs },
        rows: src.rows.value.map((r) => ({
          deviceId: r.id,
          presence: r.presence,
          screenId: r.screenId,
          battery: r.battery,
          charging: r.charging,
          latencyMs: r.latencyMs,
          ...(r.checks ? { checks: r.checks } : {}),
          ...(r.shoot ? { shoot: r.shoot } : {}),
        })),
        values: Object.fromEntries(src.variables.value.map((v) => [v.def.id, v.value])),
        formerCentral: net.formerCentral.value,
        ...(src.rehearsal.value ? { rehearsal: true as const } : {}),
        ...(scene && !src.openElsewhere?.value ? { open: true as const } : {}),
      };
    });
    this.actions = src;
    const timer = setInterval(() => this.tick.value++, VALUES_EVERY_MS);
    let projectTimer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    this.stops.push(
      () => clearInterval(timer),
      () => clearTimeout(projectTimer),
      effect(() => {
        for (const s of this.net.peers.value) {
          if (this.seen.has(s)) continue;
          this.seen.add(s);
          s.onMessage((m) => this.receive(s, m));
        }
      }),
      // A new operator gets the project and the state at once.
      effect(() => {
        for (const s of this.operators()) {
          if (this.lastState.has(s)) continue;
          this.lastState.set(s, '');
          this.markStale(s);
        }
      }),
      effect(() => {
        const text = JSON.stringify(this.state.value);
        for (const s of this.operators()) {
          if (this.lastState.get(s) === text) continue;
          this.lastState.set(s, text);
          s.send(this.state.peek());
        }
      }),
      effect(() => {
        void project.value;
        if (first) {
          first = false;
          return;
        }
        clearTimeout(projectTimer);
        projectTimer = setTimeout(() => {
          for (const s of this.operators()) this.markStale(s);
        }, PROJECT_AFTER_MS);
      }),
    );
  }

  private readonly actions: OperatorSource;

  dispose(): void {
    for (const s of this.stops) s();
  }

  private operators(): PeerSession[] {
    return this.net.peers.value.filter((s) => s.open.value && s.remote.value?.role === 'operator');
  }

  private markStale(session: PeerSession): void {
    this.stale.add(session);
    void this.sendProject(session);
  }

  /** One transfer at a time per operator; an edit during it sends again after. */
  private async sendProject(session: PeerSession): Promise<void> {
    if (this.sending.has(session)) return;
    this.sending.add(session);
    try {
      while (this.stale.has(session) && session.open.peek()) {
        this.stale.delete(session);
        await this.deliveries.sendProject(session);
      }
    } finally {
      this.sending.delete(session);
    }
  }

  private receive(session: PeerSession, m: Wire): void {
    const role = session.remote.peek()?.role;
    // The devices' notices, for the operators' panels.
    if (role === 'actor') {
      if (m.type === 'notice') for (const s of this.operators()) s.send(m);
      return;
    }
    if (role !== 'operator') return;
    const a = this.actions;
    switch (m.type) {
      // It follows this central after a takeover (board AV): the state and the project again.
      case 'takeover':
        this.lastState.set(session, JSON.stringify(this.state.peek()));
        session.send(this.state.peek());
        this.markStale(session);
        return;
      case 'clock':
        if (m.command.kind === 'start') void this.rehearsal.start();
        else if (m.command.kind === 'pause') this.rehearsal.pause();
        else this.rehearsal.restart();
        return;
      case 'activate':
        if (a.canActivate.peek()) a.activate(m.sceneId);
        return;
      case 'simulation':
        return a.setSimulation(m.deviceId, m.on);
      case 'restartTake':
        return a.restartTake(m.deviceId);
      case 'command':
        return a.fire(m.deviceId, m.commandId);
      case 'shoot': {
        const { type: _, deviceId, ...patch } = m;
        return a.setShoot(deviceId, patch);
      }
      case 'slateNow':
        return a.showSlate(m.deviceId);
      case 'calibrate':
        return a.calibrate(m.deviceId);
      case 'variableOp':
        return a.setVariable(m.op.variableId, m.op.value);
      case 'resend':
        return a.resend(m.deviceId, m.messageId);
      default:
        return;
    }
  }
}
