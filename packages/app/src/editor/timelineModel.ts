// SPDX-License-Identifier: GPL-3.0-or-later
// What the timeline panel draws (boards J and M2), without the DOM: how far it
// reaches, the time signals of each device (the editable ones and the ones
// that follow from time on a screen), and the ticks of the ruler.
import type { Participant, Scene, Take, Timeline } from '@simulacrum/core';

const S = 1_000_000;

/** A time signal on a device's lane. */
export interface Cue {
  ruleId: string;
  atUs: number;
  /** A device rule on scene time: moved on the timeline. Time on a screen is derived and read-only. */
  editable: boolean;
  /** For a derived one: the screen whose time it counts. */
  screenId?: string;
}

/** The scene-time signals of the device: rules of the device itself (a screen's rule only fires while it shows). */
export function sceneCues(participant: Participant): Cue[] {
  return participant.rules.flatMap((r) => (r.event.type === 'sceneTime' ? [{ ruleId: r.id, atUs: r.event.atUs, editable: true }] : [])).sort((a, b) => a.atUs - b.atUs);
}

/**
 * Time-on-screen signals that fire, from the screens the timeline shows: each
 * screen entered counts from its entry, and fires if it is still shown then.
 */
export function derivedCues(participant: Participant, timeline: Timeline | undefined, horizonUs: number): Cue[] {
  if (!timeline) return [];
  const out: Cue[] = [];
  for (const span of timeline.screens) {
    const screen = participant.screens.find((s) => s.id === span.screenId);
    if (!screen) continue;
    const until = span.toUs ?? horizonUs;
    for (const r of screen.rules) {
      if (r.event.type !== 'screenTime') continue;
      const at = span.fromUs + r.event.atUs;
      if (at <= until && at <= horizonUs) out.push({ ruleId: r.id, atUs: at, editable: false, screenId: screen.id });
    }
  }
  return out.sort((a, b) => a.atUs - b.atUs);
}

/**
 * How far the timeline reaches: the take's planned length, or past the last
 * scene-time signal, and never under a minute; rounded up to 10 s.
 */
export function horizonFor(scene: Scene, take: Take | undefined): number {
  const last = Math.max(0, ...scene.participants.flatMap((p) => sceneCues(p).map((c) => c.atUs)));
  const want = Math.max(60 * S, take?.durationUs ?? 0, last + 30 * S);
  return Math.ceil(want / (10 * S)) * 10 * S;
}

/** Ruler ticks: a step that leaves at least `minPx` between labels. */
export function ticks(horizonUs: number, pxPerS: number, minPx = 64): number[] {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = (steps.find((s) => s * pxPerS >= minPx) ?? 600) * S;
  const out: number[] = [];
  for (let at = 0; at <= horizonUs; at += step) out.push(at);
  return out;
}

/** Arrow keys move a signal by a tenth of a second, a second with Shift. */
export const nudgeUs = (shift: boolean): number => (shift ? S : S / 10);

/** Snaps a dragged instant to tenths of a second, never before 00:00. */
export const snapUs = (us: number): number => Math.max(0, Math.round(us / (S / 10)) * (S / 10));
