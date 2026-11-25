// SPDX-License-Identifier: GPL-3.0-or-later
// Jump to an instant of the timeline: replays the time signals in order from
// the start of the take and ignores input (touches, clicks, keys). For a
// device alone; seekScene in analysis/scene.ts also carries the messages and
// variables that the other devices' time signals send.
import { pauseClock } from '../clock/sceneClock.ts';
import type { EngineContext } from './context.ts';
import { createDeviceState, step } from './step.ts';
import type { DeviceState, Effect } from './types.ts';
import { presentation } from './view.ts';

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
