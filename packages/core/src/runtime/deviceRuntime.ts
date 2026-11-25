// SPDX-License-Identifier: GPL-3.0-or-later
// Thin layer between the engine and the ports. It still sets no timers: the
// host asks nextWakeMonotonic() and calls wake() at that instant.
import type { EngineContext } from '../engine/context.ts';
import { nextWake, step } from '../engine/step.ts';
import type { DeviceState, Effect, EngineInput, InputBody } from '../engine/types.ts';
import { isRecorded, newLog } from '../log/inputLog.ts';
import { resumeSnapshot, takeSnapshot, type Snapshot } from '../log/snapshot.ts';
import type { Clock, MediaOutput, Storage, Transport } from '../ports.ts';
import type { Wire } from '../protocol/wire.ts';

export interface RuntimePorts {
  clock: Clock;
  transport: Transport;
  storage: Storage;
  output: MediaOutput;
}

export interface RuntimeOptions {
  projectId: string;
  /** central = monotonic + offsetUs, from estimateOffset; 0 on the central itself. */
  offsetUs: number;
}

export class DeviceRuntime {
  private pendingLog: string[] = [];
  private logStarted = false;
  private readonly unsubscribe: () => void;

  constructor(
    readonly ctx: EngineContext,
    private current: DeviceState,
    private readonly ports: RuntimePorts,
    private options: RuntimeOptions,
  ) {
    this.unsubscribe = ports.transport.onReceive((m) => this.receive(m));
  }

  /** Reopens after a close: the instant comes from the wall clock, then the new monotonic clock is mapped onto it. */
  static resume(ctx: EngineContext, snapshot: Snapshot, ports: RuntimePorts, projectId: string): DeviceRuntime | null {
    const r = resumeSnapshot(snapshot, ports.clock.wall());
    if (r.status !== 'ok') return null;
    const runtime = new DeviceRuntime(ctx, r.state, ports, { projectId, offsetUs: r.centralNowUs - ports.clock.monotonic() });
    // The log of this take already has its header.
    runtime.logStarted = true;
    runtime.wake();
    return runtime;
  }

  get state(): DeviceState {
    return this.current;
  }

  centralNow(): number {
    return this.ports.clock.monotonic() + this.options.offsetUs;
  }

  setOffset(offsetUs: number): void {
    this.options = { ...this.options, offsetUs };
  }

  input(body: InputBody): Effect[] {
    return this.run({ ...body, centralUs: this.centralNow() } as EngineInput);
  }

  /** Called by the host when nextWakeMonotonic() is due. */
  wake(): Effect[] {
    return this.run({ type: 'advance', centralUs: this.centralNow() });
  }

  /** Local monotonic instant of the next scheduled thing, or null. */
  nextWakeMonotonic(): number | null {
    const central = nextWake(this.ctx, this.current);
    return central === null ? null : central - this.options.offsetUs;
  }

  /** Messages from other devices become engine inputs; the rest belongs to the network layer. */
  receive(message: Wire): void {
    const me = this.current.deviceId;
    switch (message.type) {
      case 'variableOp':
        this.input({ type: 'variableOp', op: message.op });
        break;
      case 'message':
        if (message.envelope.to === me) this.input({ type: 'message', envelope: message.envelope });
        break;
      case 'command':
        if (message.deviceId === me) this.input({ type: 'command', commandId: message.commandId });
        break;
      case 'clock':
        this.input({ type: 'clock', command: message.command });
        break;
      case 'restartTake':
        if (message.deviceId === null || message.deviceId === me) this.input({ type: 'restartTake' });
        break;
      default:
        break;
    }
  }

  /** Writes the inputs recorded since the last call to the take's log. */
  async flushLog(): Promise<void> {
    const s = this.current;
    if (s.takeId === null) {
      this.pendingLog = [];
      return;
    }
    const lines: string[] = [];
    if (!this.logStarted) {
      lines.push(JSON.stringify(newLog(s.sceneId, s.takeId, s.deviceId).header));
      this.logStarted = true;
    }
    lines.push(...this.pendingLog);
    this.pendingLog = [];
    if (lines.length) await this.ports.storage.appendLog(this.options.projectId, s.takeId, s.deviceId, lines.join('\n') + '\n');
  }

  async saveSnapshot(): Promise<void> {
    await this.ports.storage.saveSnapshot(takeSnapshot(this.current, this.ports.clock.wall()));
  }

  dispose(): void {
    this.unsubscribe();
  }

  private run(input: EngineInput): Effect[] {
    const r = step(this.ctx, this.current, input);
    this.current = r.state;
    if (isRecorded(input) && this.current.takeId !== null) this.pendingLog.push(JSON.stringify(input));
    for (const effect of r.effects) this.apply(effect);
    return r.effects;
  }

  private apply(effect: Effect): void {
    if (effect.type === 'sendMessage') this.ports.transport.send({ type: 'message', envelope: effect.envelope });
    else if (effect.type === 'broadcastVariable') this.ports.transport.send({ type: 'variableOp', op: effect.op });
    else this.ports.output.apply(effect);
  }
}
