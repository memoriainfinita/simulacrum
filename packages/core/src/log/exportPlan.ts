// SPDX-License-Identifier: GPL-3.0-or-later
// What the clean video of one attempt covers (board T): from the scene's
// 00:00, which the slate marks on camera, to the last thing the log holds;
// and the audio the device played in that span, as segments to mix.
import { sceneTimeAt } from '../clock/sceneClock.ts';
import type { EngineContext } from '../engine/context.ts';
import { step } from '../engine/step.ts';
import type { DeviceState } from '../engine/types.ts';
import { mediaPositions } from '../engine/view.ts';
import { initialState, type InputLog } from './inputLog.ts';

export interface ExportSpan {
  /** Central instant of scene 00:00: the end of the slate after the Iniciar that got there (one stopped during the slate does not count). */
  zeroCentralUs: number;
  /** Central instant of the last input: the video ends here. */
  endCentralUs: number;
}

/** The span of a log, or null when it never started (no 00:00 to export from). */
export function exportSpan(ctx: EngineContext, log: InputLog): ExportSpan | null {
  let state = initialState(ctx, log.header);
  // Without operator the clock started by itself with the take.
  let zero: number | null = state.clock.running ? state.clock.anchorUs - state.clock.baseUs : null;
  for (const input of log.inputs) {
    state = step(ctx, state, input).state;
    // Until 00:00 has passed, each Iniciar sets it again: the slate may be stopped and started over.
    if ((zero === null || !state.started) && input.type === 'clock' && input.command.kind === 'start' && state.clock.running) {
      // Scene time at the anchor is the base; 00:00 is that far before or after it.
      zero = state.clock.anchorUs - state.clock.baseUs;
    }
  }
  // Never started, or stopped during the slate for good.
  if (zero === null || (!state.started && !state.clock.running)) return null;
  const last = log.inputs.reduce((m, i) => Math.max(m, i.centralUs), zero);
  return { zeroCentralUs: zero, endCentralUs: Math.max(zero, last) };
}

/** Frames of a span at a rate: one at 00:00 and one per frame until the end is covered. */
export const frameCount = (span: ExportSpan, fps: number): number => Math.max(1, Math.ceil(((span.endCentralUs - span.zeroCentralUs) * fps) / 1_000_000) + 1);

/** A stretch of one medium sounding, in the video's time. */
export interface AudioSegment {
  /** Sound key, or "video:<elementId>". */
  key: string;
  mediaId: string;
  loop: boolean;
  /** Video time (from 00:00) where it starts and ends sounding. */
  fromUs: number;
  toUs: number;
  /** Position in the medium at `fromUs`. */
  offsetUs: number;
}

/** What sounds at one frame: from the state the frame draws. */
export interface AudioSample {
  /** Video time of the frame. */
  atUs: number;
  sources: { key: string; mediaId: string; loop: boolean; offsetUs: number }[];
}

/** The sounds and videos playing in a state at a central instant (none while the clock is stopped or before 00:00). */
export function audioSample(state: DeviceState, centralUs: number, zeroCentralUs: number): AudioSample {
  const atUs = centralUs - zeroCentralUs;
  const playing = state.clock.running && sceneTimeAt(state.clock, centralUs) >= 0;
  if (!playing) return { atUs, sources: [] };
  const m = mediaPositions(state, centralUs);
  return {
    atUs,
    sources: [
      ...m.sounds.map((x) => ({ key: String(x.key), mediaId: x.mediaId, loop: x.loop, offsetUs: Math.max(0, x.offsetUs) })),
      ...m.videos.map((x) => ({ key: `video:${x.elementId}`, mediaId: x.mediaId, loop: x.loop, offsetUs: Math.max(0, x.offsetUs) })),
    ],
  };
}

/**
 * Joins the samples of every frame into segments: one goes on while its source
 * is there and its position moves with the video's time (a pause, a jump or a
 * restart of the same medium starts a new segment). Each segment ends at the
 * first frame without it, or at `endUs`.
 */
export function audioSegments(samples: readonly AudioSample[], endUs: number): AudioSegment[] {
  const done: AudioSegment[] = [];
  let open = new Map<string, AudioSegment & { lastAtUs: number; lastOffsetUs: number }>();
  for (const s of samples) {
    const next = new Map<string, AudioSegment & { lastAtUs: number; lastOffsetUs: number }>();
    for (const src of s.sources) {
      const seg = open.get(src.key);
      // One frame of slack: offsets are whole microseconds, frame instants are rounded down.
      const continues = seg && seg.mediaId === src.mediaId && Math.abs(src.offsetUs - seg.lastOffsetUs - (s.atUs - seg.lastAtUs)) <= 2;
      if (seg && continues) {
        seg.lastAtUs = s.atUs;
        seg.lastOffsetUs = src.offsetUs;
        next.set(src.key, seg);
        open.delete(src.key);
      } else {
        next.set(src.key, { key: src.key, mediaId: src.mediaId, loop: src.loop, fromUs: s.atUs, toUs: s.atUs, offsetUs: src.offsetUs, lastAtUs: s.atUs, lastOffsetUs: src.offsetUs });
      }
    }
    for (const seg of open.values()) done.push(close(seg, s.atUs));
    open = next;
  }
  for (const seg of open.values()) done.push(close(seg, endUs));
  return done.sort((a, b) => a.fromUs - b.fromUs || a.key.localeCompare(b.key));
}

function close(seg: AudioSegment & { lastAtUs: number; lastOffsetUs: number }, atUs: number): AudioSegment {
  return { key: seg.key, mediaId: seg.mediaId, loop: seg.loop, fromUs: seg.fromUs, toUs: Math.max(seg.fromUs, atUs), offsetUs: seg.offsetUs };
}
