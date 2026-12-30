// SPDX-License-Identifier: GPL-3.0-or-later
// Timeline of one device, derived by running the engine itself with no input:
// what follows from time signals alone is exact (conditions included), and
// whatever waits for the actor ends in "hasta toque". For a whole scene, with
// the messages and variables the devices send each other, see scene.ts.
import type { EngineContext } from '../engine/context.ts';
import { createDeviceState, nextWake, step } from '../engine/step.ts';
import type { DeviceState, Effect } from '../engine/types.ts';

/**
 * Instants a derivation visits before giving up. The chain limit already stops
 * what repeats at one instant; this stops a flow that goes round every few
 * milliseconds, whose steps would block the interface.
 */
export const MAX_INSTANTS = 20_000;

export interface ScreenSpan {
  screenId: string;
  overlay: boolean;
  fromUs: number;
  /** null: the screen stays until the actor does something ("hasta toque") or the horizon. */
  toUs: number | null;
}

export interface SoundSpan {
  mediaId: string;
  fromUs: number;
  toUs: number | null;
}

export interface Timeline {
  screens: ScreenSpan[];
  sounds: SoundSpan[];
  /** The horizon, or the limit of instants, was reached while signals were still pending. */
  truncated: boolean;
}

/** Initial state on a virtual timebase where central time equals scene time, already running. */
export function virtualStart(ctx: EngineContext, takeId: string | null): DeviceState {
  return { ...createDeviceState(ctx, { takeId, autoStart: false, centralUs: 0 }), clock: { running: true, baseUs: 0, anchorUs: 0 } };
}

/** Builds the screen and sound spans of one device from its successive steps. */
export class TimelineBuilder {
  private readonly screens: ScreenSpan[] = [];
  private readonly sounds = new Map<number, SoundSpan>();
  private readonly open = { base: null as ScreenSpan | null, overlay: null as ScreenSpan | null };

  /**
   * Each step covers one instant, `atUs` (both callers step to the next wake):
   * a sound played in the step that is no longer playing after it started and
   * ended at that instant (zero length, or stopped at once).
   */
  observe(before: DeviceState, after: DeviceState, effects: readonly Effect[], atUs: number): void {
    if (!before.started && after.started) this.openSpan(after.screen.id, false, 0);
    for (const e of effects) {
      if (e.type === 'navigate') {
        this.close(this.open.overlay, e.atUs);
        if (e.overlay) this.openSpan(e.to, true, e.atUs);
        else {
          this.open.overlay = null;
          this.close(this.open.base, e.atUs);
          this.openSpan(e.to, false, e.atUs);
        }
      } else if (e.type === 'closePopup') {
        this.close(this.open.overlay, e.atUs);
        this.open.overlay = null;
      }
    }
    const keysNow = new Set(after.sounds.map((x) => x.key));
    for (const e of effects) {
      if (e.type === 'playSound' && !keysNow.has(e.key) && !this.sounds.has(e.key)) this.sounds.set(e.key, { mediaId: e.mediaId, fromUs: atUs, toUs: atUs });
    }
    for (const sound of after.sounds) {
      if (!this.sounds.has(sound.key)) this.sounds.set(sound.key, { mediaId: sound.mediaId, fromUs: sound.startedAtUs, toUs: null });
    }
    for (const [key, span] of this.sounds) if (span.toUs === null && !keysNow.has(key)) span.toUs = atUs;
  }

  finish(last: DeviceState, truncated: boolean): Timeline {
    if (!last.started && this.screens.length === 0) this.openSpan(last.screen.id, false, 0);
    return { screens: this.screens, sounds: [...this.sounds.values()], truncated };
  }

  private openSpan(screenId: string, overlay: boolean, at: number): void {
    const span: ScreenSpan = { screenId, overlay, fromUs: at, toUs: null };
    this.screens.push(span);
    if (overlay) this.open.overlay = span;
    else this.open.base = span;
  }

  private close(span: ScreenSpan | null, at: number): void {
    if (span && span.toUs === null) span.toUs = at;
  }
}

export function deriveTimeline(ctx: EngineContext, takeId: string | null, horizonUs: number): Timeline {
  let state = virtualStart(ctx, takeId);
  const builder = new TimelineBuilder();
  let truncated = false;
  for (let visited = 0; ; visited++) {
    const wake = nextWake(ctx, state);
    if (wake === null) break;
    if (wake > horizonUs || visited >= MAX_INSTANTS) {
      truncated = true;
      break;
    }
    const before = state;
    const r = step(ctx, state, { type: 'advance', centralUs: wake });
    state = r.state;
    builder.observe(before, state, r.effects, wake);
  }
  return builder.finish(state, truncated);
}
