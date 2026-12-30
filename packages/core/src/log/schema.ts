// SPDX-License-Identifier: GPL-3.0-or-later
// Validation of inputs coming from outside: the input log and the network.
import * as v from 'valibot';
import { IdSchema, MicrosSchema, ValueSchema } from '../model/schema.ts';

const n = v.number();
/** Chain depth of what sent it; absent in logs recorded before format 6. */
const depth = v.exactOptional(v.pipe(v.number(), v.integer(), v.minValue(0)));
const target = v.variant('kind', [
  v.strictObject({ kind: v.literal('element'), elementId: IdSchema }),
  v.strictObject({ kind: v.literal('screen') }),
  v.strictObject({ kind: v.literal('notification') }),
]);

export const VarOpSchema = v.strictObject({
  variableId: IdSchema,
  deviceId: IdSchema,
  atUs: MicrosSchema,
  seq: v.pipe(v.number(), v.integer(), v.minValue(0)),
  run: v.pipe(v.number(), v.integer(), v.minValue(0)),
  kind: v.picklist(['set', 'increment']),
  value: ValueSchema,
  depth,
});

export const EnvelopeSchema = v.strictObject({
  messageId: IdSchema,
  from: IdSchema,
  to: IdSchema,
  sentAtUs: MicrosSchema,
  seq: v.pipe(v.number(), v.integer(), v.minValue(0)),
  run: v.pipe(v.number(), v.integer(), v.minValue(0)),
  depth,
});

export const ClockCommandSchema = v.variant('kind', [
  v.strictObject({ kind: v.literal('start'), atCentralUs: MicrosSchema }),
  v.strictObject({ kind: v.literal('pause'), atCentralUs: MicrosSchema }),
  v.strictObject({
    kind: v.literal('reset'),
    run: v.pipe(v.number(), v.integer(), v.minValue(0)),
    takeId: v.exactOptional(v.nullable(IdSchema)),
  }),
]);

const at = { centralUs: MicrosSchema };

export const EngineInputSchema = v.variant('type', [
  v.strictObject({ ...at, type: v.literal('advance') }),
  v.strictObject({
    ...at,
    type: v.literal('pointer'),
    gesture: v.picklist(['tap', 'doubleTap', 'longPress', 'click', 'doubleClick', 'rightClick', 'hoverEnter', 'hoverLeave']),
    target,
    x: n,
    y: n,
  }),
  v.strictObject({ ...at, type: v.literal('pointerMove'), x: n, y: n }),
  v.strictObject({ ...at, type: v.literal('swipe'), direction: v.picklist(['up', 'down', 'left', 'right']), target, x: n, y: n }),
  v.strictObject({ ...at, type: v.literal('wheel'), direction: v.picklist(['up', 'down']), target, x: n, y: n }),
  v.strictObject({ ...at, type: v.literal('scroll'), elementId: IdSchema, offset: n }),
  v.strictObject({ ...at, type: v.literal('key'), key: v.string(), code: v.exactOptional(v.string()), ctrl: v.boolean(), alt: v.boolean(), shift: v.boolean(), meta: v.boolean() }),
  v.strictObject({ ...at, type: v.literal('back') }),
  v.strictObject({ ...at, type: v.literal('command'), commandId: IdSchema }),
  v.strictObject({ ...at, type: v.literal('message'), envelope: EnvelopeSchema }),
  v.strictObject({ ...at, type: v.literal('variableOp'), op: VarOpSchema }),
  v.strictObject({ ...at, type: v.literal('clock'), command: ClockCommandSchema }),
  v.strictObject({ ...at, type: v.literal('restartTake') }),
]);
