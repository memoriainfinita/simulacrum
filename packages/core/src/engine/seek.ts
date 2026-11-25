// SPDX-License-Identifier: GPL-3.0-or-later
// Jump to an instant of the timeline: replays the time signals in order from
// the start of the take and ignores input (touches, clicks, keys).
import { pauseClock } from '../clock/sceneClock.ts';
import type { EngineContext } from './context.ts';
import { createDeviceState, step } from './step.ts';
import type { DeviceState, Effect } from './types.ts';

export function seek(ctx: EngineContext, takeId: string | null, targetSceneUs: number): { state: DeviceState; effects: Effect[] } {
  const initial = createDeviceState(ctx, { takeId, autoStart: false, centralUs: 0 });
  // Virtual timebase: central time equals scene time.
  const running: DeviceState = { ...initial, clock: { running: true, baseUs: 0, anchorUs: 0 } };
  const result = step(ctx, running, { type: 'advance', centralUs: Math.max(0, targetSceneUs) });
  return { state: { ...result.state, clock: pauseClock(result.state.clock, targetSceneUs) }, effects: result.effects };
}
