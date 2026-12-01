// SPDX-License-Identifier: GPL-3.0-or-later
// Takes (board AE): the initial state of a take taken from what the devices
// show at an instant ("Usar el estado actual"), and the number of the next
// attempt at a take, so a new recording never overwrites an earlier one.
import type { DeviceState } from '../engine/types.ts';
import type { Scene, Take } from '../model/schema.ts';
import { isSystemVariable } from '../vars/system.ts';

/**
 * The initial state that starts a take where the devices are now. Only what
 * differs from the flow is kept: a device on its own start screen and a
 * variable at its initial value follow the flow if it changes later. System
 * variables belong to each device and are left out.
 */
export function captureInitial(scene: Scene, states: Readonly<Record<string, DeviceState>>): Take['initial'] {
  const startScreens: Record<string, string> = {};
  for (const p of scene.participants) {
    const state = states[p.deviceId];
    if (state && state.screen.id !== p.startScreenId) startScreens[p.deviceId] = state.screen.id;
  }
  const variables: Take['initial']['variables'] = {};
  for (const def of scene.variables) {
    if (isSystemVariable(def.id)) continue;
    for (const p of scene.participants) {
      const value = states[p.deviceId]?.vars.values[def.id];
      if (value === undefined) continue;
      if (value !== def.initial) variables[def.id] = value;
      break;
    }
  }
  return { variables, startScreens };
}

/** The next attempt at a take: one after the highest recorded, from 1. */
export function nextRun(recordedRuns: Iterable<number>): number {
  let max = 0;
  for (const r of recordedRuns) if (r > max) max = r;
  return max + 1;
}
