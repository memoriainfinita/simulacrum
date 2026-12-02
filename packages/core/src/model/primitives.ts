// SPDX-License-Identifier: GPL-3.0-or-later
// Schemas the project and the system pack share. Apart so that neither model
// imports the other's module while it is still being evaluated.
import * as v from 'valibot';

/** Integer microseconds. Every time value in the core uses this unit. */
export const MicrosSchema = v.pipe(v.number(), v.integer());
export const NonNegMicrosSchema = v.pipe(v.number(), v.integer(), v.minValue(0));
export const IdSchema = v.pipe(v.string(), v.minLength(1));

export const DeviceTypeSchema = v.picklist(['phone', 'tablet', 'pc', 'monitor']);

export const SwipeDirectionSchema = v.picklist(['up', 'down', 'left', 'right']);

export const TransitionSchema = v.variant('type', [
  v.strictObject({ type: v.literal('none') }),
  v.strictObject({ type: v.literal('fade'), durationUs: NonNegMicrosSchema }),
  v.strictObject({ type: v.literal('slide'), durationUs: NonNegMicrosSchema, direction: SwipeDirectionSchema }),
]);
export type Transition = v.InferOutput<typeof TransitionSchema>;
