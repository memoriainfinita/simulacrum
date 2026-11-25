// SPDX-License-Identifier: GPL-3.0-or-later
// Supervision by state replication: the operator draws the same runtime from
// a copy of the actor's state. One full snapshot, then the top-level fields
// that changed; the variables go apart, only the ones that changed.
import type { DeviceState } from '../engine/types.ts';
import type { Value, VarOp, VarStore } from '../vars/store.ts';

/** Variables that changed: their operations and value; `initial` only when it changed (a reset). */
export interface VarsPatch {
  initial?: Record<string, Value>;
  ops: Record<string, VarOp[]>;
  values: Record<string, Value>;
}

export interface ReplicaUpdate {
  seq: number;
  full: boolean;
  changes: Partial<Record<keyof DeviceState, unknown>>;
  vars?: VarsPatch;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function varsPatch(prev: VarStore, next: VarStore): VarsPatch | null {
  const patch: VarsPatch = { ops: {}, values: {} };
  let any = false;
  if (!same(prev.initial, next.initial)) {
    patch.initial = next.initial;
    any = true;
  }
  for (const id of Object.keys(next.values)) {
    if (prev.values[id] === next.values[id] && (prev.ops[id] === next.ops[id] || same(prev.ops[id], next.ops[id]))) continue;
    patch.ops[id] = next.ops[id] ?? [];
    patch.values[id] = next.values[id]!;
    any = true;
  }
  return any ? patch : null;
}

export function replicaUpdate(prev: DeviceState | null, next: DeviceState, seq: number): ReplicaUpdate {
  if (!prev) return { seq, full: true, changes: { ...next } };
  const changes: Partial<Record<keyof DeviceState, unknown>> = {};
  for (const key of Object.keys(next) as (keyof DeviceState)[]) {
    if (key === 'vars') continue;
    if (!same(prev[key], next[key])) changes[key] = next[key];
  }
  const update: ReplicaUpdate = { seq, full: false, changes };
  const vars = varsPatch(prev.vars, next.vars);
  if (vars) update.vars = vars;
  return update;
}

/** Returns null when an update is missing: the operator then asks for a full one. */
export function applyReplica(current: { seq: number; state: DeviceState } | null, update: ReplicaUpdate): { seq: number; state: DeviceState } | null {
  if (update.full) return { seq: update.seq, state: update.changes as DeviceState };
  if (!current || update.seq !== current.seq + 1) return null;
  const state = { ...current.state, ...(update.changes as Partial<DeviceState>) };
  const p = update.vars;
  if (p) {
    const v = current.state.vars;
    state.vars = { initial: p.initial ?? v.initial, ops: { ...v.ops, ...p.ops }, values: { ...v.values, ...p.values } };
  }
  return { seq: update.seq, state };
}
