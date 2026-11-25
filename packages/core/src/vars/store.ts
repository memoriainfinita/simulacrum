// SPDX-License-Identifier: GPL-3.0-or-later
// Variables as a log of operations. The value is the result of applying the
// operations in order of instant (central time), then device id, then sequence.
// Writes keep "last one wins"; increments made apart from each other add up.
import type { VariableDef } from '../model/schema.ts';

export type Value = boolean | number | string;

export interface VarOp {
  variableId: string;
  deviceId: string;
  /** Central-time instant of the write. */
  atUs: number;
  /** Per-device counter: makes the order total and repeated deliveries harmless. */
  seq: number;
  kind: 'set' | 'increment';
  value: Value;
}

export interface VarStore {
  initial: Record<string, Value>;
  ops: Record<string, VarOp[]>;
  values: Record<string, Value>;
}

export function compareOps(a: VarOp, b: VarOp): number {
  if (a.atUs !== b.atUs) return a.atUs - b.atUs;
  if (a.deviceId !== b.deviceId) return a.deviceId < b.deviceId ? -1 : 1;
  return a.seq - b.seq;
}

export function createStore(initial: Record<string, Value>): VarStore {
  const ops: Record<string, VarOp[]> = {};
  for (const id of Object.keys(initial)) ops[id] = [];
  return { initial: { ...initial }, ops, values: { ...initial } };
}

export function validValue(def: Pick<VariableDef, 'type' | 'options'>, value: Value): boolean {
  switch (def.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'text':
      return typeof value === 'string';
    case 'option':
      return typeof value === 'string' && (def.options ?? []).includes(value);
  }
}

function fold(initial: Value, ops: readonly VarOp[]): Value {
  let value = initial;
  for (const op of ops) value = applyOne(value, op);
  return value;
}

function applyOne(value: Value, op: VarOp): Value {
  if (op.kind === 'set') return op.value;
  return typeof value === 'number' && typeof op.value === 'number' ? value + op.value : value;
}

export interface ApplyResult {
  store: VarStore;
  changed: boolean;
  /** The operation was already known (same device and sequence). */
  duplicate: boolean;
}

export function applyOp(store: VarStore, op: VarOp): ApplyResult {
  const list = store.ops[op.variableId];
  const initial = store.initial[op.variableId];
  if (list === undefined || initial === undefined) return { store, changed: false, duplicate: false };
  if (list.some((o) => o.deviceId === op.deviceId && o.seq === op.seq)) return { store, changed: false, duplicate: true };

  const before = store.values[op.variableId]!;
  let i = list.length;
  while (i > 0 && compareOps(list[i - 1]!, op) > 0) i--;
  const ops = [...list.slice(0, i), op, ...list.slice(i)];
  // Appended in order: apply on top. Arrived late: recompute from the start.
  const after = i === list.length ? applyOne(before, op) : fold(initial, ops);
  return {
    store: { initial: store.initial, ops: { ...store.ops, [op.variableId]: ops }, values: { ...store.values, [op.variableId]: after } },
    changed: after !== before,
    duplicate: false,
  };
}
