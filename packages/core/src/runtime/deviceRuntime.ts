// SPDX-License-Identifier: GPL-3.0-or-later
// Thin layer between the engine and the ports. It still sets no timers: the
// host asks nextWakeMonotonic() and calls wake() at that instant.
import type { EngineContext } from '../engine/context.ts';
import { nextWake, step } from '../engine/step.ts';
import type { DeviceState, Effect, EngineInput, InputBody } from '../engine/types.ts';
import { presentation } from '../engine/view.ts';
import { isRecorded, newLog, type LogHeader } from '../log/inputLog.ts';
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

/** Log of one attempt at a take on this device: lines wait here until flushLog() writes them. */
interface TakeLog {
  takeId: string;
  run: number;
  header: LogHeader;
  headerWritten: boolean;
  pending: string[];
}

export class DeviceRuntime {
  private readonly logs = new Map<string, TakeLog>();
  private readonly unsubscribe: () => void;
  /** The write under way: the next one waits for it, so lines keep their order and none is written twice. */
  private writing: Promise<void> | null = null;

  /** `headerWritten`: the log of the current take already exists (resuming). */
  constructor(
    readonly ctx: EngineContext,
    private current: DeviceState,
    private readonly ports: RuntimePorts,
    private options: RuntimeOptions,
    headerWritten = false,
  ) {
    this.openLog(current, headerWritten);
    this.unsubscribe = ports.transport.onReceive((m) => this.receive(m));
  }

  /**
   * Reopens after a close: the instant comes from the wall clock, then the new
   * monotonic clock is mapped onto it. The engine first catches up with what
   * fell due while it was off; then sounds, videos, theme, brightness and the
   * notification are put where the state is now.
   */
  static resume(ctx: EngineContext, snapshot: Snapshot, ports: RuntimePorts, projectId: string): DeviceRuntime | null {
    const r = resumeSnapshot(snapshot, ports.clock.wall());
    if (r.status !== 'ok') return null;
    const runtime = new DeviceRuntime(ctx, r.state, ports, { projectId, offsetUs: r.centralNowUs - ports.clock.monotonic() }, true);
    runtime.catchUp();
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
    return this.run({ ...body, centralUs: this.stamp() } as EngineInput);
  }

  /** An input with its own instant (replaying a log): taken no earlier than what was already processed. */
  inject(input: EngineInput): Effect[] {
    return this.run({ ...input, centralUs: Math.max(input.centralUs, this.current.centralUs) } as EngineInput);
  }

  /** Called by the host when nextWakeMonotonic() is due. */
  wake(): Effect[] {
    return this.run({ type: 'advance', centralUs: this.stamp() });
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
        if (message.deviceId === me) this.input({ type: 'restartTake' });
        break;
      default:
        break;
    }
  }

  /** Writes the inputs recorded since the last call to each take's log. */
  flushLog(): Promise<void> {
    const write = this.writing ? this.writing.then(() => this.writeLogs(), () => this.writeLogs()) : this.writeLogs();
    this.writing = write;
    const done = () => {
      if (this.writing === write) this.writing = null;
    };
    write.then(done, done);
    return write;
  }

  /** What a failed write could not keep stays pending, header included, for the next one. */
  private async writeLogs(): Promise<void> {
    for (const log of this.logs.values()) {
      const count = log.pending.length;
      const lines = [...(log.headerWritten ? [] : [JSON.stringify(log.header)]), ...log.pending];
      if (lines.length === 0) continue;
      await this.ports.storage.appendLog(this.options.projectId, log.takeId, log.run, this.current.deviceId, lines.join('\n') + '\n');
      log.headerWritten = true;
      log.pending.splice(0, count);
    }
  }

  async saveSnapshot(): Promise<void> {
    await this.ports.storage.saveSnapshot(takeSnapshot(this.current, this.ports.clock.wall(), this.centralNow()));
  }

  dispose(): void {
    this.unsubscribe();
  }

  /**
   * The engine never goes back in time: an input stamped earlier than what it
   * already processed (the offset was corrected backwards) is taken at that
   * instant. The log records the instant the engine used, so replay matches.
   */
  private stamp(): number {
    return Math.max(this.centralNow(), this.current.centralUs);
  }

  /**
   * After resuming: what happened during the gap is not played out (a sound
   * that ended, a screen already left); only what other devices must know and
   * the notices go out, then the output is set from the state reached.
   */
  private catchUp(): void {
    const r = step(this.ctx, this.current, { type: 'advance', centralUs: this.stamp() });
    this.current = r.state;
    for (const effect of r.effects) {
      if (effect.type === 'sendMessage' || effect.type === 'broadcastVariable' || effect.type === 'notice') this.apply(effect);
    }
    for (const effect of presentation(this.current, this.centralNow())) this.ports.output.apply(effect);
  }

  private openLog(state: DeviceState, headerWritten: boolean): void {
    const key = logKey(state);
    if (state.takeId === null || key === null || this.logs.has(key)) return;
    this.logs.set(key, { takeId: state.takeId, run: state.run, header: newLog(state, this.ctx).header, headerWritten, pending: [] });
  }

  private run(input: EngineInput): Effect[] {
    const before = logKey(this.current);
    const r = step(this.ctx, this.current, input);
    this.current = r.state;
    // The input belongs to the attempt it happened in, also a reset that starts another.
    if (isRecorded(input) && before !== null) this.logs.get(before)?.pending.push(JSON.stringify(input));
    if (logKey(this.current) !== before) this.openLog(this.current, false);
    for (const effect of r.effects) this.apply(effect);
    return r.effects;
  }

  private apply(effect: Effect): void {
    if (effect.type === 'sendMessage') this.ports.transport.send({ type: 'message', envelope: effect.envelope });
    else if (effect.type === 'broadcastVariable') this.ports.transport.send({ type: 'variableOp', op: effect.op });
    else this.ports.output.apply(effect);
  }
}

/** One log per take and run: a full reset starts another attempt with its own log. */
function logKey(state: DeviceState): string | null {
  return state.takeId === null ? null : `${state.takeId}#${state.run}`;
}
