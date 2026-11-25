// SPDX-License-Identifier: GPL-3.0-or-later
// Timeline of one device, derived by running the engine itself with no input:
// what follows from time signals alone is exact (conditions included), and
// whatever waits for the actor ends in "hasta toque".
import type { EngineContext } from '../engine/context.ts';
import { createDeviceState, nextWake, step } from '../engine/step.ts';
import type { DeviceState } from '../engine/types.ts';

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
  /** The horizon was reached while signals were still pending. */
  truncated: boolean;
}

export function deriveTimeline(ctx: EngineContext, takeId: string | null, horizonUs: number): Timeline {
  let state: DeviceState = {
    ...createDeviceState(ctx, { takeId, autoStart: false, centralUs: 0 }),
    clock: { running: true, baseUs: 0, anchorUs: 0 },
  };
  const screens: ScreenSpan[] = [];
  const sounds = new Map<number, SoundSpan>();
  const open = { base: null as ScreenSpan | null, overlay: null as ScreenSpan | null };

  const openSpan = (screenId: string, overlay: boolean, at: number) => {
    const span: ScreenSpan = { screenId, overlay, fromUs: at, toUs: null };
    screens.push(span);
    if (overlay) open.overlay = span;
    else open.base = span;
  };
  const close = (span: ScreenSpan | null, at: number) => {
    if (span && span.toUs === null) span.toUs = at;
  };

  let at = 0;
  let truncated = false;
  for (let guard = 0; guard < 100_000; guard++) {
    const wake = nextWake(ctx, state);
    if (wake === null) break;
    if (wake > horizonUs) {
      truncated = true;
      break;
    }
    const before = state;
    const r = step(ctx, state, { type: 'advance', centralUs: wake });
    state = r.state;
    at = wake;
    if (!before.started && state.started) openSpan(state.screen.id, false, 0);
    for (const e of r.effects) {
      if (e.type === 'navigate') {
        if (e.overlay) {
          close(open.overlay, e.atUs);
          openSpan(e.to, true, e.atUs);
        } else {
          close(open.overlay, e.atUs);
          open.overlay = null;
          close(open.base, e.atUs);
          openSpan(e.to, false, e.atUs);
        }
      } else if (e.type === 'closePopup') {
        close(open.overlay, e.atUs);
        open.overlay = null;
      }
    }
    const keysNow = new Set(state.sounds.map((x) => x.key));
    for (const sound of state.sounds) {
      if (!sounds.has(sound.key)) sounds.set(sound.key, { mediaId: sound.mediaId, fromUs: sound.startedAtUs, toUs: null });
    }
    for (const [key, span] of sounds) if (span.toUs === null && !keysNow.has(key)) span.toUs = at;
  }
  if (!state.started && screens.length === 0) openSpan(state.screen.id, false, 0);
  return { screens, sounds: [...sounds.values()], truncated };
}
