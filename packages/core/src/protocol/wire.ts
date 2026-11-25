// SPDX-License-Identifier: GPL-3.0-or-later
// Messages between devices over the data channel. Connection handling
// (WebRTC, signalling) is outside the core; these are the envelopes and the
// validation of what arrives.
import * as v from 'valibot';
import { IdSchema, MicrosSchema } from '../model/schema.ts';
import { EnvelopeSchema, VarOpSchema } from '../log/schema.ts';

const int = v.pipe(v.number(), v.integer(), v.minValue(0));

export const WireSchema = v.variant('type', [
  // pairing and identity
  v.strictObject({
    type: v.literal('hello'),
    instanceId: IdSchema,
    appVersion: v.string(),
    formatVersion: int,
    role: v.picklist(['central', 'operator', 'actor']),
  }),
  v.strictObject({ type: v.literal('assign'), instanceId: IdSchema, deviceId: IdSchema }),
  // clock offset
  v.strictObject({ type: v.literal('ping'), t0: MicrosSchema }),
  v.strictObject({ type: v.literal('pong'), t0: MicrosSchema, t1: MicrosSchema, t2: MicrosSchema }),
  // project
  v.strictObject({ type: v.literal('push'), sceneIds: v.array(IdSchema), project: v.unknown(), changedOnly: v.boolean() }),
  v.strictObject({ type: v.literal('pushStatus'), sceneId: IdSchema, status: v.picklist(['upToDate', 'outdated', 'incompatible']) }),
  v.strictObject({ type: v.literal('activateScene'), sceneId: IdSchema }),
  // take control
  v.strictObject({ type: v.literal('clock'), command: v.variant('kind', [
    v.strictObject({ kind: v.literal('start'), atCentralUs: MicrosSchema }),
    v.strictObject({ kind: v.literal('pause'), atCentralUs: MicrosSchema }),
    v.strictObject({ kind: v.literal('reset') }),
  ]) }),
  v.strictObject({ type: v.literal('restartTake'), deviceId: v.nullable(IdSchema), takeId: v.nullable(IdSchema) }),
  v.strictObject({ type: v.literal('command'), deviceId: IdSchema, commandId: IdSchema, atCentralUs: MicrosSchema }),
  v.strictObject({ type: v.literal('variableOp'), op: VarOpSchema }),
  v.strictObject({ type: v.literal('message'), envelope: EnvelopeSchema }),
  // logs and supervision
  v.strictObject({ type: v.literal('log'), takeId: IdSchema, deviceId: IdSchema, text: v.string() }),
  v.strictObject({ type: v.literal('replica'), deviceId: IdSchema, seq: int, full: v.boolean(), changes: v.record(v.string(), v.unknown()) }),
  // succession
  v.strictObject({ type: v.literal('operators'), order: v.array(IdSchema) }),
  v.strictObject({ type: v.literal('takeover'), instanceId: IdSchema }),
]);
export type Wire = v.InferOutput<typeof WireSchema>;

export function parseWire(data: unknown): Wire | null {
  const r = v.safeParse(WireSchema, data);
  return r.success ? r.output : null;
}
