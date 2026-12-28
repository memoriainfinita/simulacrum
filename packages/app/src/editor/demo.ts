import { effect, type Signal } from '@preact/signals';
import type { Project } from '@simulacrum/core';
import { listLogs } from '../ports/storage.ts';
import type { Rehearsal } from './rehearsal.ts';

/** The recorded attempt the example's demo plays back (2026-12-28). */
export interface Demo {
  takeId: string;
  run: number;
}

/** The example has something to show: a take of the scene with an attempt it ships. */
export function hasDemo(project: Project): boolean {
  return project.scenes.some((s) => s.takes.some((t) => t.recordings.length > 0));
}

/** The first take of the scene with an attempt kept in this browser, and its first attempt; null without one. */
export async function demoAttempt(project: Project, sceneId: string): Promise<Demo | null> {
  const scene = project.scenes.find((s) => s.id === sceneId);
  for (const take of scene?.takes ?? []) {
    if (take.recordings.length === 0) continue;
    const runs = (await listLogs(project.id, take.id).catch(() => [])).map((l) => l.run);
    if (runs.length > 0) return { takeId: take.id, run: Math.min(...runs) };
  }
  return null;
}

/** Plays the demo from its start; the notice goes when the attempt cannot be read. */
export async function playDemo(rehearsal: Rehearsal, demo: Signal<Demo | null>): Promise<void> {
  const d = demo.peek();
  if (!d) return;
  const ok = await rehearsal.replay(d.takeId, d.run);
  if (!ok) demo.value = null;
}

/** Anything else that rebuilds the previews (Reiniciar, a jump, Iniciar) ends the demo, and its notice with it. */
export function watchDemo(rehearsal: Rehearsal, demo: Signal<Demo | null>): void {
  let seen = false;
  effect(() => {
    const playing = rehearsal.replaying.value;
    const d = demo.value;
    if (!d) {
      seen = false;
      return;
    }
    if (playing && playing.takeId === d.takeId && playing.run === d.run) {
      seen = true;
      return;
    }
    if (seen) demo.value = null;
  });
}
