// SPDX-License-Identifier: GPL-3.0-or-later
// Input log: one JSONL file per take and device, readable in git. The first
// line is the header; each following line is one input as the engine got it.
// Replaying the log with a virtual clock gives the same states and effects.
import * as v from 'valibot';
import { frameTimeUs, sceneTimeAt } from '../clock/sceneClock.ts';
import { migrateLogLine, versionOf, type Json, type MigrationChain } from '../format/migrate.ts';
import { ENGINE_VERSION, FORMAT_VERSION, projectChain } from '../format/versions.ts';
import { DEFAULT_LATE_US, type EngineContext, type EngineOptions } from '../engine/context.ts';
import { createDeviceState, step } from '../engine/step.ts';
import type { DeviceState, Effect, EngineInput, TakeOrigin } from '../engine/types.ts';
import { IdSchema, MicrosSchema } from '../model/schema.ts';
import { flowFingerprint } from './fingerprint.ts';
import { EngineInputSchema } from './schema.ts';

export interface LogHeader {
  kind: 'header';
  formatVersion: number;
  engineVersion: number;
  sceneId: string;
  takeId: string | null;
  deviceId: string;
  mode: 'simulation' | 'preview';
  autoStart: boolean;
  /** How the take began: with the inputs, enough to rebuild it exactly. */
  origin: TakeOrigin;
  /** Fingerprint of the flow it was recorded with (flowFingerprint); export warns if it changed. */
  flow: string;
  /** How late a message could arrive and still count (Settings); absent in logs from before 2026-12-30: 2 s. */
  lateUs?: number;
}

export interface InputLog {
  header: LogHeader;
  inputs: EngineInput[];
}

const count = v.pipe(v.number(), v.integer(), v.minValue(0));

const HeaderSchema = v.strictObject({
  kind: v.literal('header'),
  formatVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  engineVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  sceneId: v.string(),
  takeId: v.nullable(v.string()),
  deviceId: v.string(),
  mode: v.picklist(['simulation', 'preview']),
  autoStart: v.boolean(),
  origin: v.strictObject({
    centralUs: MicrosSchema,
    startScreenId: v.nullable(IdSchema),
    run: count,
    varSeq: count,
    messageSeq: count,
    soundSeq: count,
  }),
  flow: v.string(),
  lateUs: v.exactOptional(count),
});

/** A new log for the take the state is in, starting from the state's origin. */
export function newLog(state: DeviceState, ctx: EngineContext): InputLog {
  return {
    header: {
      kind: 'header',
      formatVersion: FORMAT_VERSION,
      engineVersion: ENGINE_VERSION,
      sceneId: state.sceneId,
      takeId: state.takeId,
      deviceId: state.deviceId,
      mode: state.mode,
      autoStart: state.autoStart,
      origin: { ...state.origin },
      flow: flowFingerprint(ctx, state.takeId),
      lateUs: ctx.maxMessageDelayUs,
    },
    inputs: [],
  };
}

/** The engine options a log was recorded with: its replay takes and drops the same messages. */
export const optionsOf = (header: LogHeader): EngineOptions => ({ maxMessageDelayUs: header.lateUs ?? DEFAULT_LATE_US });

/** The state the take began in, rebuilt from a log header: replay starts from here. */
export function initialState(ctx: EngineContext, header: LogHeader): DeviceState {
  const o = header.origin;
  return createDeviceState(ctx, {
    takeId: header.takeId,
    mode: header.mode,
    autoStart: header.autoStart,
    centralUs: o.centralUs,
    run: o.run,
    ...(o.startScreenId !== null ? { startScreenId: o.startScreenId } : {}),
    counters: { varSeq: o.varSeq, messageSeq: o.messageSeq, soundSeq: o.soundSeq },
  });
}

/** Advance ticks carry no information and are left out. */
export const isRecorded = (input: EngineInput): boolean => input.type !== 'advance';

export function serializeLog(log: InputLog): string {
  return [log.header, ...log.inputs.filter(isRecorded)].map((x) => JSON.stringify(x)).join('\n') + '\n';
}

export type ParsedLog =
  /** `engineDiffers`: recorded with another engine version; replay may not match the take. */
  | { status: 'ok'; log: InputLog; engineDiffers: boolean }
  | { status: 'newer'; version: number }
  | { status: 'invalid'; line: number; message: string };

export function parseLog(text: string, chain: MigrationChain = projectChain): ParsedLog {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { status: 'invalid', line: 1, message: 'empty' };
  let raw: Record<string, Json>[];
  try {
    raw = lines.map((l) => JSON.parse(l) as Record<string, Json>);
  } catch (e) {
    return { status: 'invalid', line: 0, message: String(e) };
  }
  const version = versionOf(raw[0], chain);
  if (version.status === 'newer') return { status: 'newer', version: version.version };
  if (version.status === 'invalid') return { status: 'invalid', line: 1, message: version.reason };
  const from = version.status === 'older' ? version.from : chain.current;
  const migrated = raw.map((line, i) => migrateLogLine(line, i === 0 ? 'header' : 'entry', from, chain));

  const header = v.safeParse(HeaderSchema, migrated[0]);
  if (!header.success) return { status: 'invalid', line: 1, message: header.issues[0]?.message ?? 'header' };
  const inputs: EngineInput[] = [];
  for (let i = 1; i < migrated.length; i++) {
    const parsed = v.safeParse(EngineInputSchema, migrated[i]);
    if (!parsed.success) return { status: 'invalid', line: i + 1, message: parsed.issues[0]?.message ?? 'entry' };
    inputs.push(parsed.output as EngineInput);
  }
  return { status: 'ok', log: { header: header.output, inputs }, engineDiffers: header.output.engineVersion !== ENGINE_VERSION };
}

/**
 * A log moved in central time, to replay it live on another timebase: the
 * origin, each input's instant and the central instants inside it (clock
 * commands, variable writes, messages) move by the same amount.
 */
export function shiftLog(log: InputLog, deltaUs: number): InputLog {
  const inputs = log.inputs.map((input): EngineInput => {
    const centralUs = input.centralUs + deltaUs;
    switch (input.type) {
      case 'clock':
        return input.command.kind === 'reset' ? { ...input, centralUs } : { ...input, centralUs, command: { ...input.command, atCentralUs: input.command.atCentralUs + deltaUs } };
      case 'variableOp':
        return { ...input, centralUs, op: { ...input.op, atUs: input.op.atUs + deltaUs } };
      case 'message':
        return { ...input, centralUs, envelope: { ...input.envelope, sentAtUs: input.envelope.sentAtUs + deltaUs } };
      default:
        return { ...input, centralUs };
    }
  });
  return { header: { ...log.header, origin: { ...log.header.origin, centralUs: log.header.origin.centralUs + deltaUs } }, inputs };
}

/** Central instant of the first Iniciar in the log: where the take's scene clock first ran. */
export function firstStartUs(log: InputLog): number | null {
  for (const input of log.inputs) if (input.type === 'clock' && input.command.kind === 'start') return input.command.atCentralUs;
  return null;
}

/** Replays every input in order. */
export function replay(ctx: EngineContext, initial: DeviceState, inputs: readonly EngineInput[]): { state: DeviceState; effects: Effect[] } {
  let state = initial;
  const effects: Effect[] = [];
  for (const input of inputs) {
    const r = step(ctx, state, input);
    state = r.state;
    effects.push(...r.effects);
  }
  return { state, effects };
}

/**
 * Frame by frame for export: before each frame, the inputs that happened by
 * then are applied, and the state is advanced to the frame's instant.
 * `zeroCentralUs` is the central instant of scene 00:00 in the recorded take.
 */
export function* replayFrames(
  ctx: EngineContext,
  initial: DeviceState,
  inputs: readonly EngineInput[],
  zeroCentralUs: number,
  fps: number,
  frames: number,
): Generator<{ frame: number; centralUs: number; sceneUs: number; state: DeviceState; effects: Effect[] }> {
  let state = initial;
  let next = 0;
  for (let frame = 0; frame < frames; frame++) {
    const centralUs = zeroCentralUs + frameTimeUs(frame, fps);
    const effects: Effect[] = [];
    while (next < inputs.length && inputs[next]!.centralUs <= centralUs) {
      const r = step(ctx, state, inputs[next]!);
      state = r.state;
      effects.push(...r.effects);
      next++;
    }
    const r = step(ctx, state, { type: 'advance', centralUs });
    state = r.state;
    effects.push(...r.effects);
    yield { frame, centralUs, sceneUs: sceneTimeAt(state.clock, centralUs), state, effects };
  }
}
