// SPDX-License-Identifier: GPL-3.0-or-later
// Scene clock. All instants the engine receives are in the central device's
// timebase (microseconds); each device maps its own monotonic clock onto it
// with the measured offset. Scene time is derived from that.

export type Micros = number;

export interface SceneClock {
  running: boolean;
  /** Scene time at `anchorUs`. */
  baseUs: Micros;
  /** Central-time instant where scene time equals `baseUs`. */
  anchorUs: Micros;
}

export const stoppedClock = (): SceneClock => ({ running: false, baseUs: 0, anchorUs: 0 });

export function sceneTimeAt(clock: SceneClock, centralUs: Micros): Micros {
  return clock.running ? clock.baseUs + (centralUs - clock.anchorUs) : clock.baseUs;
}

/**
 * Start (or continue after a pause) at a central-time instant chosen in the
 * future by the operator, so every device starts together. From zero, the
 * slate runs first: scene time is negative while it shows and 0 when it ends.
 */
export function startClock(clock: SceneClock, atCentralUs: Micros, slateUs: Micros): SceneClock {
  if (clock.running) return clock;
  const preRoll = clock.baseUs === 0 ? slateUs : 0;
  return { running: true, baseUs: clock.baseUs, anchorUs: atCentralUs + preRoll };
}

/**
 * "Parar" pauses: Iniciar continues from the same scene time. The engine only
 * pauses at the current instant or later, never in the past, so scene time
 * does not go back over signals that already fired.
 */
export function pauseClock(clock: SceneClock, atCentralUs: Micros): SceneClock {
  if (!clock.running) return clock;
  // A pause during the slate goes back to zero, so the slate shows again.
  const at = Math.max(0, sceneTimeAt(clock, atCentralUs));
  return { running: false, baseUs: at, anchorUs: atCentralUs };
}

/** Within the pre-roll before 00:00 (the slate's length, common to the scene). */
export function inSlate(clock: SceneClock, centralUs: Micros, slateUs: Micros): boolean {
  if (!clock.running || slateUs === 0) return false;
  const t = sceneTimeAt(clock, centralUs);
  return t < 0 && t >= -slateUs;
}

/**
 * Frame instants for export, relative to scene zero. Each frame is computed
 * from its index, so there is no accumulated drift; at 24 fps the instants
 * are rounded down to the microsecond (error under 1 µs per frame).
 */
export function frameTimeUs(frame: number, fps: number): Micros {
  return Math.floor((frame * 1_000_000) / fps);
}
