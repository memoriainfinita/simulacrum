// SPDX-License-Identifier: GPL-3.0-or-later
// Supervision by state replication: the operator draws the same runtime from
// a copy of the actor's state. One full snapshot, then the top-level fields
// that changed.
import type { DeviceState } from '../engine/types.ts';

export interface ReplicaUpdate {
  seq: number;
  full: boolean;
  changes: Partial<Record<keyof DeviceState, unknown>>;
}

export function replicaUpdate(prev: DeviceState | null, next: DeviceState, seq: number): ReplicaUpdate {
  if (!prev) return { seq, full: true, changes: { ...next } };
  const changes: Partial<Record<keyof DeviceState, unknown>> = {};
  for (const key of Object.keys(next) as (keyof DeviceState)[]) {
    if (JSON.stringify(prev[key]) !== JSON.stringify(next[key])) changes[key] = next[key];
  }
  return { seq, full: false, changes };
}

/** Returns null when an update is missing: the operator then asks for a full one. */
export function applyReplica(current: { seq: number; state: DeviceState } | null, update: ReplicaUpdate): { seq: number; state: DeviceState } | null {
  if (update.full) return { seq: update.seq, state: update.changes as DeviceState };
  if (!current || update.seq !== current.seq + 1) return null;
  return { seq: update.seq, state: { ...current.state, ...(update.changes as Partial<DeviceState>) } };
}
