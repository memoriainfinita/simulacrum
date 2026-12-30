// SPDX-License-Identifier: GPL-3.0-or-later
// Where a real device goes when the central tells it where the scene stands
// (`take`), and whether one that comes back after a cut is still there: with
// the link lost it went on by itself, and the scene may have been stopped,
// started or moved meanwhile.
import { rebaseState, resumeFrom, sceneTimeAt, seek, step, type DeviceState, type EngineContext, type SceneClock, type Wire } from '@simulacrum/core';

type Take = Extract<Wire, { type: 'take' }>;
type Point = Pick<Take, 'sceneId' | 'takeId' | 'run' | 'clock'>;

/** Closer than this, both clocks say the same. */
const SAME_US = 150_000;

const timeOf = (c: SceneClock, centralUs: number): number => (c.running ? sceneTimeAt(c, centralUs) : c.baseUs);
const sameAttempt = (s: DeviceState, p: Point): boolean => s.sceneId === p.sceneId && s.takeId === p.takeId && s.run === p.run;

/** The device is in the attempt and at the instant the scene is. */
export function isThere(state: DeviceState, point: Point, centralUs: number): boolean {
  return sameAttempt(state, point) && state.clock.running === point.clock.running && Math.abs(timeOf(state.clock, centralUs) - timeOf(point.clock, centralUs)) < SAME_US;
}

/** The first of a device's own states that can be carried on to where the scene is: of this attempt, and not past it. */
export function ownState(states: readonly (DeviceState | undefined)[], point: Point, centralUs: number): DeviceState | null {
  const at = Math.max(0, timeOf(point.clock, centralUs));
  return states.find((s): s is DeviceState => s !== undefined && sameAttempt(s, point) && lastUs(s) <= at + SAME_US) ?? null;
}

/** Scene time of the last thing the state processed. */
const lastUs = (s: DeviceState): number => timeOf(s.clock, s.centralUs);

/**
 * The state a `take` puts the device in, paused at the take's scene time:
 * its own (`own`), carried on to there, or else what the flow alone gives.
 */
export function stateForTake(ctx: EngineContext, m: Point, own: DeviceState | null, centralUs: number): DeviceState {
  const at = Math.max(0, timeOf(m.clock, centralUs));
  let reached: DeviceState | null = null;
  let left = own && ownState([own], m, centralUs);
  if (left) {
    // It was paused and the scene went on: it does too, from where it was.
    if (!left.clock.running && at > left.clock.baseUs) left = step(ctx, left, { type: 'clock', command: { kind: 'start', atCentralUs: left.centralUs }, centralUs: left.centralUs }).state;
    // The central instant where its own clock reads the take's scene time.
    reached = resumeFrom(ctx, left, left.clock.running ? left.clock.anchorUs + (at - left.clock.baseUs) : left.centralUs).state;
  }
  reached ??= seek(ctx, m.takeId, at).state;
  return { ...rebaseState(reached, centralUs), run: m.run, mode: 'simulation' };
}
