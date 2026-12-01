// SPDX-License-Identifier: GPL-3.0-or-later
// System variables belong to each device: their initial value comes from the
// scene's fiction, rules read and write them, and they cannot be renamed.
import type { Fiction, SystemInitial, VariableDef } from '../model/schema.ts';

export const SYSTEM_VARIABLES = ['system:battery', 'system:signal', 'system:wifi'] as const;
export type SystemVariableId = (typeof SYSTEM_VARIABLES)[number];

export const isSystemVariable = (id: string): id is SystemVariableId =>
  (SYSTEM_VARIABLES as readonly string[]).includes(id);

/** The device's own initial values in the scene, when it has them, go over the fiction's. */
export function systemVariableDefs(fiction: Fiction, own: SystemInitial = {}): VariableDef[] {
  return [
    { id: 'system:battery', name: 'battery', type: 'number', initial: own.battery ?? fiction.battery, showInOperator: true },
    { id: 'system:signal', name: 'signal', type: 'number', initial: own.signal ?? fiction.signal, showInOperator: true },
    { id: 'system:wifi', name: 'wifi', type: 'number', initial: own.wifi ?? fiction.wifi, showInOperator: true },
  ];
}
