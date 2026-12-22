// SPDX-License-Identifier: GPL-3.0-or-later
// Jump to an instant of the timeline: replays the time signals in order from
// the start of the take and ignores input (touches, clicks, keys). For a
// device alone; seekScene in analysis/scene.ts also carries the messages and
// variables that the other devices' time signals send.
import { pauseClock, sceneTimeAt } from '../clock/sceneClock.ts';
import type { EngineContext } from './context.ts';
import { createDeviceState, step } from './step.ts';
import type { DeviceState, Effect } from './types.ts';
import { presentation } from './view.ts';

/**
 * A state reached on the virtual timebase, moved onto a real one so a live
 * runtime can carry on from it: what is kept in central time (the last
 * instant processed, the origin, the variable writes) moves by the same
 * amount, so their order stays; scene times do not change. Paused states only:
 * the clock keeps its scene time and anchors at `centralUs`.
 */
export function rebaseState(state: DeviceState, centralUs: number): DeviceState {
  if (state.clock.running) throw new Error('rebaseState needs a paused clock');
  const delta = centralUs - state.centralUs;
  const ops: DeviceState['vars']['ops'] = {};
  for (const [id, list] of Object.entries(state.vars.ops)) ops[id] = list.map((op) => ({ ...op, atUs: op.atUs + delta }));
  return {
    ...state,
    centralUs,
    origin: { ...state.origin, centralUs: state.origin.centralUs + delta },
    clock: { ...state.clock, anchorUs: centralUs },
    pauseAtCentralUs: null,
    vars: { ...state.vars, ops },
  };
}

/**
 * The same state on another central's time (a takeover, board AV): every
 * instant kept in central time moves by `deltaUs`, running or not, so the
 * scene time and what is scheduled stay where they were.
 */
export function shiftCentral(state: DeviceState, deltaUs: number): DeviceState {
  if (deltaUs === 0) return state;
  const ops: DeviceState['vars']['ops'] = {};
  for (const [id, list] of Object.entries(state.vars.ops)) ops[id] = list.map((op) => ({ ...op, atUs: op.atUs + deltaUs }));
  return {
    ...state,
    centralUs: state.centralUs + deltaUs,
    origin: { ...state.origin, centralUs: state.origin.centralUs + deltaUs },
    clock: { ...state.clock, anchorUs: state.clock.anchorUs + deltaUs },
    pauseAtCentralUs: state.pauseAtCentralUs === null ? null : state.pauseAtCentralUs + deltaUs,
    vars: { ...state.vars, ops },
  };
}

/**
 * The state at `targetSceneUs`, paused, and the effects that put the output
 * there (sounds and videos from their position), not the ones that led there.
 * Virtual timebase: central time equals scene time.
 */
export function seek(ctx: EngineContext, takeId: string | null, targetSceneUs: number): { state: DeviceState; effects: Effect[] } {
  const initial = createDeviceState(ctx, { takeId, autoStart: false, centralUs: 0 });
  const running: DeviceState = { ...initial, clock: { running: true, baseUs: 0, anchorUs: 0 } };
  const target = Math.max(0, targetSceneUs);
  const result = step(ctx, running, { type: 'advance', centralUs: target });
  const state = { ...result.state, clock: pauseClock(result.state.clock, target) };
  return { state, effects: presentation(state, target) };
}

/**
 * A device's own state as the central last had it (its replica), carried on
 * to `centralUs` when the device comes back after leaving the page (design of
 * 2026-12-22): what is due meanwhile happens without its effects, and what was
 * done on the device (touches, typed text, scroll) stays. Paused at the scene
 * time of that instant, with the effects that put the output there, like seek.
 */
export function resumeFrom(ctx: EngineContext, state: DeviceState, centralUs: number): { state: DeviceState; effects: Effect[] } {
  const advanced = state.clock.running ? step(ctx, state, { type: 'advance', centralUs }).state : state;
  const paused = { ...advanced, clock: pauseClock(advanced.clock, Math.max(centralUs, advanced.centralUs)) };
  return { state: paused, effects: presentation(paused, sceneTimeAt(paused.clock, centralUs)) };
}
