// SPDX-License-Identifier: GPL-3.0-or-later
// Block 10: time and takes (boards J, AE, M2).
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { seekScene } from '../src/analysis/scene.ts';
import type { EditResult } from '../src/edit/history.ts';
import { captureInitial, nextRun } from '../src/edit/takes.ts';
import { createContext } from '../src/engine/context.ts';
import { rebaseState, shiftCentral } from '../src/engine/seek.ts';
import { sceneTimeAt } from '../src/clock/sceneClock.ts';
import { createDeviceState, step } from '../src/engine/step.ts';
import { firstStartUs, initialState, newLog, replay, shiftLog } from '../src/log/inputLog.ts';
import { moveToTrash, planRestore, purge, restore, takeIdsOf } from '../src/edit/trash.ts';
import { v3to4 } from '../src/format/v4.ts';
import { ProjectSchema } from '../src/model/schema.ts';
import type { IdSource } from '../src/ports.ts';
import { marta, S, structuredCloneJson } from './helpers.ts';

const ids = (): IdSource => {
  let n = 0;
  return { next: () => `n-${++n}` };
};

function ok(r: EditResult) {
  if (r.status !== 'ok') throw new Error(`refused: ${JSON.stringify(r.notice)}`);
  const parsed = v.safeParse(ProjectSchema, r.change.project);
  if (!parsed.success) throw new Error(`invalid project: ${JSON.stringify(parsed.issues[0]?.path?.map((p) => p.key))}`);
  return r.change.project;
}

describe('format 4', () => {
  it('turns recording on in every scene, also in the trash', () => {
    const doc = structuredCloneJson(fixture) as unknown as Record<string, never>;
    const scene = structuredCloneJson((fixture as { scenes: unknown[] }).scenes[0]);
    const out = v3to4.project({ ...doc, formatVersion: 3, trash: [{ id: 't', kind: 'scene', deletedAt: 'x', origin: {}, item: scene }] } as never) as never as {
      scenes: { recordInputs: boolean }[];
      trash: { item: { recordInputs: boolean } }[];
    };
    expect(out.scenes.every((s) => s.recordInputs)).toBe(true);
    expect(out.trash[0]!.item.recordInputs).toBe(true);
  });

  it('keeps a scene that already says it', () => {
    const doc = structuredCloneJson(fixture) as unknown as { scenes: Record<string, unknown>[] };
    doc.scenes[0]!['recordInputs'] = false;
    const out = v3to4.project(doc as never) as never as { scenes: { recordInputs: boolean }[] };
    expect(out.scenes[0]!.recordInputs).toBe(false);
  });
});

describe('takes in the trash', () => {
  it('goes to the trash and back, in its place in the list order', () => {
    const p = marta();
    const gone = ok(moveToTrash(p, { kind: 'take', sceneId: 'scene-1', id: 'take-2' }, 't', 'now'));
    expect(gone.scenes[0]!.takes.map((t) => t.id)).toEqual(['take-1']);
    expect(gone.trash[0]).toMatchObject({ kind: 'take', origin: { sceneId: 'scene-1' } });
    expect(takeIdsOf(gone.trash[0]!)).toEqual(['take-2']);
    const [plan] = planRestore(gone, ['t']);
    expect(plan).toMatchObject({ kind: 'take', name: 'Toma 2: ya contestada', nameTaken: false, requires: [] });
    const back = ok(restore(gone, [{ entryId: 't' }], ids()));
    expect(back.scenes[0]!.takes.map((t) => t.id)).toEqual(['take-1', 'take-2']);
    expect(back.trash).toEqual([]);
  });

  it('a take whose scene is in the trash asks for the scene and goes back into it', () => {
    const p = marta();
    const second = { ...structuredCloneJson(p.scenes[0]!), id: 'scene-2', name: 'Dos' };
    const two = { ...p, scenes: [...p.scenes, second] };
    const noTake = ok(moveToTrash(two, { kind: 'take', sceneId: 'scene-2', id: 'take-1' }, 't1', 'now'));
    const noScene = ok(moveToTrash(noTake, { kind: 'scene', sceneId: 'scene-2' }, 't2', 'now'));
    const [plan] = planRestore(noScene, ['t1']);
    expect(plan!.requires).toEqual(['t2']);
    const back = ok(restore(noScene, [{ entryId: 't1' }, { entryId: 't2' }], ids()));
    expect(back.scenes[1]!.takes.map((t) => t.id)).toEqual(['take-2', 'take-1']);
  });

  it('names its logs when deleted for good, also inside a deleted scene', () => {
    const p = marta();
    const second = { ...structuredCloneJson(p.scenes[0]!), id: 'scene-2', name: 'Dos' };
    const gone = ok(moveToTrash({ ...p, scenes: [...p.scenes, second] }, { kind: 'scene', sceneId: 'scene-2' }, 't', 'now'));
    expect(takeIdsOf(gone.trash[0]!)).toEqual(['take-1', 'take-2']);
    expect(purge(gone, 'all').project.trash).toEqual([]);
  });

  it('a renamed sibling makes the restored take take another name', () => {
    const p = marta();
    const gone = ok(moveToTrash(p, { kind: 'take', sceneId: 'scene-1', id: 'take-2' }, 't', 'now'));
    const clash = { ...gone, scenes: [{ ...gone.scenes[0]!, takes: [{ ...gone.scenes[0]!.takes[0]!, name: 'Toma 2: ya contestada' }] }] };
    expect(planRestore(clash, ['t'])[0]).toMatchObject({ nameTaken: true, suggestedName: 'Toma 2: ya contestada (2)' });
  });
});

describe('take initial state', () => {
  it('takes the screens and variables of an instant, only where they differ from the flow', () => {
    const p = marta();
    const states = Object.fromEntries(Object.entries(seekScene(p, 'scene-1', 'take-1', 5 * S)).map(([id, r]) => [id, r.state]));
    const initial = captureInitial(p.scenes[0]!, states);
    expect(initial.startScreens).toEqual({ 'dev-phone': 's-call' });
    expect(initial.variables).toEqual({ 'v-count': 1 });
  });

  it('at 00:00 there is nothing to keep', () => {
    const p = marta();
    const states = Object.fromEntries(Object.entries(seekScene(p, 'scene-1', 'take-1', 0)).map(([id, r]) => [id, r.state]));
    expect(captureInitial(p.scenes[0]!, states)).toEqual({ variables: {}, startScreens: {} });
  });

  it('numbers attempts after the highest recorded', () => {
    expect(nextRun([])).toBe(1);
    expect(nextRun([1, 3, 2])).toBe(4);
  });
});

describe('replaying a log on another timebase', () => {
  it('gives the same take, moved in central time', () => {
    const ctx = createContext(marta(), 'scene-1', 'dev-phone');
    const state = createDeviceState(ctx, { centralUs: 7 * S, takeId: 'take-1', autoStart: false, mode: 'preview', run: 3 });
    const log = newLog(state, ctx);
    log.inputs.push(
      { type: 'clock', command: { kind: 'start', atCentralUs: 8 * S }, centralUs: 8 * S },
      { type: 'variableOp', op: { variableId: 'v-answered', deviceId: 'dev-laptop', atUs: 9 * S, seq: 0, run: 3, kind: 'set', value: true }, centralUs: 9 * S },
      { type: 'clock', command: { kind: 'pause', atCentralUs: 20 * S }, centralUs: 20 * S },
    );
    expect(firstStartUs(log)).toBe(8 * S);
    const moved = shiftLog(log, 500 * S);
    expect(firstStartUs(moved)).toBe(508 * S);
    const a = replay(ctx, initialState(ctx, log.header), log.inputs).state;
    const b = replay(ctx, initialState(ctx, moved.header), moved.inputs).state;
    expect(b.screen).toEqual(a.screen);
    expect(b.clock.baseUs).toBe(a.clock.baseUs);
    expect(b.vars.values).toEqual(a.vars.values);
    expect(b.run).toBe(3);
  });
});

describe('seek', () => {
  const phoneAt = (takeId: string, atUs: number) => seekScene(marta(), 'scene-1', takeId, atUs)['dev-phone']!;

  it('before the ring the phone is locked and silent', () => {
    const r = phoneAt('take-1', 2 * S);
    expect(r.state.screen.id).toBe('s-lock');
    expect(r.state.clock.running).toBe(false);
    expect(r.effects.filter((e) => e.type === 'playSound')).toEqual([]);
  });

  it('in the call the ring plays from where it would be', () => {
    const r = phoneAt('take-1', 5 * S);
    expect(r.state.screen.id).toBe('s-call');
    expect(r.effects.find((e) => e.type === 'playSound')).toMatchObject({ mediaId: 'm-ring', offsetUs: 2 * S });
  });

  it('after the call times out the ring has stopped', () => {
    const r = phoneAt('take-1', 25 * S);
    expect(r.state.screen.id).toBe('s-lock');
    expect(r.effects.filter((e) => e.type === 'playSound')).toEqual([]);
  });

  it('starts from the take: another take starts elsewhere', () => {
    expect(phoneAt('take-2', 1 * S).state.screen.id).toBe('s-chat');
  });

  it('a state moved onto a live clock goes on as if it had run there', () => {
    const p = marta();
    const ctx = createContext(p, 'scene-1', 'dev-phone');
    const at = rebaseState(phoneAt('take-1', 2 * S).state, 1000 * S);
    expect(at.centralUs).toBe(1000 * S);
    const started = step(ctx, at, { type: 'clock', command: { kind: 'start', atCentralUs: 1000 * S }, centralUs: 1000 * S });
    const later = step(ctx, started.state, { type: 'advance', centralUs: 1001 * S + S / 2 });
    expect(later.state.screen.id).toBe('s-call');
    expect(later.effects.find((e) => e.type === 'playSound')).toMatchObject({ mediaId: 'm-ring' });
    expect(() => rebaseState(started.state, 0)).toThrow();
  });

  it('a running state moved onto another central goes on at the same scene time', () => {
    const p = marta();
    const ctx = createContext(p, 'scene-1', 'dev-phone');
    const at = rebaseState(phoneAt('take-1', 2 * S).state, 1000 * S);
    const running = step(ctx, at, { type: 'clock', command: { kind: 'start', atCentralUs: 1000 * S }, centralUs: 1000 * S }).state;
    // The new central's time is 500 s behind the old one's.
    const moved = shiftCentral(running, -500 * S);
    expect(sceneTimeAt(moved.clock, 500 * S + S / 2)).toBe(sceneTimeAt(running.clock, 1000 * S + S / 2));
    const later = step(ctx, moved, { type: 'advance', centralUs: 501 * S + S / 2 });
    expect(later.state.screen.id).toBe('s-call');
    expect(shiftCentral(running, 0)).toBe(running);
  });

  it('jumping back gives the same state as jumping there first', () => {
    const there = phoneAt('take-1', 5 * S);
    phoneAt('take-1', 25 * S);
    expect(phoneAt('take-1', 5 * S)).toEqual(there);
  });
});
