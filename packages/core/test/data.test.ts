// SPDX-License-Identifier: GPL-3.0-or-later
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { addMedia, addOption, changeVariableType, removeOption, renameOption, replaceMedia, setSystemInitial } from '../src/edit/data.ts';
import type { EditResult } from '../src/edit/history.ts';
import { create, duplicate, update } from '../src/edit/ops.ts';
import { applyPatches } from '../src/edit/tx.ts';
import { usages, valueUsages } from '../src/edit/usages.ts';
import { checkIntegrity } from '../src/format/integrity.ts';
import { loadProject } from '../src/format/load.ts';
import { ProjectSchema, type Media, type Project } from '../src/model/schema.ts';
import { marta } from './helpers.ts';

function ok(r: EditResult) {
  if (r.status !== 'ok') throw new Error(`refused: ${JSON.stringify(r.notice)}`);
  const parsed = v.safeParse(ProjectSchema, r.change.project);
  if (!parsed.success) throw new Error(`invalid project: ${JSON.stringify(parsed.issues[0]?.path?.map((p) => p.key))}`);
  return r.change;
}
const refused = (r: EditResult) => (r.status === 'refused' ? r.notice.code : 'ok');
const undone = (c: ReturnType<typeof ok>) => applyPatches(c.project, c.inverse);

const HASH = 'a'.repeat(64);
const image = (id: string, name: string): Media => ({ id, name, kind: 'image', file: `assets/${id}-1.png`, width: 512, height: 512, bytes: 84_000, hash: HASH });

/** The example with an option variable used in a condition, an action and a take. */
function withOptions(): Project {
  const p = marta();
  const scene = p.scenes[0]!;
  scene.variables.push({ id: 'v-mood', name: 'tema', type: 'option', options: ['día', 'noche'], initial: 'día', showInOperator: false });
  const lock = scene.participants.find((x) => x.deviceId === 'dev-phone')!.screens[0]!;
  lock.rules.push({ id: 'r-mood', event: { type: 'screenShown' }, condition: { type: 'compare', variableId: 'v-mood', op: 'eq', value: 'noche' }, actions: [{ type: 'setVariable', variableId: 'v-mood', value: 'noche' }] });
  scene.takes[0]!.initial.variables['v-mood'] = 'noche';
  return p;
}
const mood = { kind: 'variable' as const, sceneId: 'scene-1', id: 'v-mood' };

describe('media', () => {
  it('keeps loading a project saved before width, height, bytes and hash existed', () => {
    const p = marta();
    expect(p.media.every((m) => m.hash === undefined)).toBe(true);
    const json = JSON.parse(JSON.stringify(p)) as Project;
    json.media[0] = { ...json.media[0]!, width: 10, height: 10, bytes: 5, hash: HASH };
    expect(loadProject(json).status).toBe('ok');
    json.media[0] = { ...json.media[0]!, hash: 'not-a-hash' };
    expect(loadProject(json).status).not.toBe('ok');
  });

  it('imports a batch in one step with unique names, and undoes', () => {
    const p = marta();
    const c = ok(addMedia(p, [image('m-a', 'Foto de Marta'), image('m-b', 'fondo'), image('m-c', 'fondo')]));
    expect(c.project.media.slice(-3).map((m) => m.name)).toEqual(['Foto de Marta (2)', 'fondo', 'fondo (2)']);
    expect(c.label).toMatchObject({ code: 'addMedia', params: { count: 3 } });
    expect(undone(c)).toEqual(p);
    expect(refused(addMedia(p, [image('m-ring', 'x')]))).toBe('duplicateId');
    expect(refused(addMedia(p, [{ ...image('m-x', 'x'), width: 0 }]))).toBe('invalidEdit');
  });

  it('replaces the file of a medium of the same kind, keeping id, name and uses', () => {
    const p = marta();
    const before = usages(p, { kind: 'media', id: 'm-photo' }).length;
    const c = ok(replaceMedia(p, 'm-photo', { kind: 'image', file: 'assets/m-photo-2.webp', width: 800, height: 600, bytes: 1000, hash: HASH }));
    const m = c.project.media.find((x) => x.id === 'm-photo')!;
    expect(m).toMatchObject({ name: 'Foto de Marta', file: 'assets/m-photo-2.webp', width: 800 });
    expect(usages(c.project, { kind: 'media', id: 'm-photo' }).length).toBe(before);
    expect(undone(c)).toEqual(p);
    // A sound without a readable duration loses the old one.
    const s = ok(replaceMedia(p, 'm-ring', { kind: 'sound', file: 'assets/m-ring-2.ogg', bytes: 10, hash: HASH }));
    expect('durationUs' in s.project.media.find((x) => x.id === 'm-ring')!).toBe(false);
    expect(undone(s)).toEqual(p);
    expect(refused(replaceMedia(p, 'm-photo', { kind: 'video', file: 'assets/x.webm' }))).toBe('mediaKindMismatch');
    expect(refused(replaceMedia(p, 'm-none', { kind: 'image', file: 'assets/x.png' }))).toBe('notFound');
  });
});

describe('variables, messages and commands', () => {
  it('refuse a name already used in the scene, and a copy gets "(2)"', () => {
    const p = marta();
    const scene = { kind: 'scene' as const, sceneId: 'scene-1' };
    expect(refused(create(p, scene, 'variable', { id: 'v-x', name: 'contestada', type: 'boolean', initial: false, showInOperator: false }))).toBe('nameTaken');
    expect(refused(update(p, { kind: 'variable', sceneId: 'scene-1', id: 'v-count' }, { name: 'contestada' }))).toBe('nameTaken');
    ok(update(p, { kind: 'variable', sceneId: 'scene-1', id: 'v-count' }, { name: 'intentos', showInOperator: false }));
    expect(refused(create(p, scene, 'command', { id: 'c-x', name: 'Colgar' }))).toBe('nameTaken');
    const copy = ok(duplicate(p, { kind: 'message', sceneId: 'scene-1', id: 'msg-read' }, { next: () => 'msg-2' }));
    expect(copy.project.scenes[0]!.messages.find((m) => m.id === 'msg-2')!.name).toBe('Leído (2)');
  });

  it('refuse a message from a device to itself', () => {
    const p = marta();
    expect(refused(update(p, { kind: 'message', sceneId: 'scene-1', id: 'msg-read' }, { to: 'dev-phone' }))).toBe('messageToSelf');
    expect(refused(create(p, { kind: 'scene', sceneId: 'scene-1' }, 'message', { id: 'm-x', name: 'x', from: 'dev-phone', to: 'dev-phone' }))).toBe('messageToSelf');
  });

  it('change type with the new type\'s initial value', () => {
    const p = marta();
    const ref = { kind: 'variable' as const, sceneId: 'scene-1', id: 'v-count' };
    const toText = ok(changeVariableType(p, ref, 'text', 'A'));
    expect(toText.project.scenes[0]!.variables.find((x) => x.id === 'v-count')).toMatchObject({ type: 'text', initial: '' });
    expect(undone(toText)).toEqual(p);
    const toOption = ok(changeVariableType(p, ref, 'option', 'Opción 1'));
    expect(toOption.project.scenes[0]!.variables.find((x) => x.id === 'v-count')).toMatchObject({ type: 'option', options: ['Opción 1'], initial: 'Opción 1' });
    const back = ok(changeVariableType(toOption.project, ref, 'boolean', 'x'));
    const def = back.project.scenes[0]!.variables.find((x) => x.id === 'v-count')!;
    expect(def).toMatchObject({ type: 'boolean', initial: false });
    expect(def.options).toBeUndefined();
    expect(refused(changeVariableType(p, { kind: 'variable', sceneId: 'scene-1', id: 'system:battery' }, 'text', 'x'))).toBe('systemVariable');
  });

  it('find, rename and remove option values', () => {
    const p = withOptions();
    expect(checkIntegrity(p).filter((n) => n.code === 'invalidValue')).toEqual([]);
    expect(valueUsages(p, 'scene-1', 'v-mood', 'noche').map((u) => u.field).sort()).toEqual(['value', 'value', 'variables']);
    expect(valueUsages(p, 'scene-1', 'v-mood', 'día').map((u) => u.field)).toEqual(['initial']);

    const renamed = ok(renameOption(p, mood, 1, 'madrugada'));
    expect(valueUsages(renamed.project, 'scene-1', 'v-mood', 'madrugada')).toHaveLength(3);
    expect(valueUsages(renamed.project, 'scene-1', 'v-mood', 'noche')).toHaveLength(0);
    expect(checkIntegrity(renamed.project).filter((n) => n.code === 'invalidValue')).toEqual([]);
    expect(undone(renamed)).toEqual(p);
    expect(refused(renameOption(p, mood, 1, 'día'))).toBe('nameTaken');

    const added = ok(addOption(p, mood, 'tarde'));
    expect(added.project.scenes[0]!.variables.find((x) => x.id === 'v-mood')!.options).toEqual(['día', 'noche', 'tarde']);
    expect(refused(addOption(p, mood, 'noche'))).toBe('nameTaken');

    // Removing the initial option moves the initial value; other uses stay and warn.
    const removed = ok(removeOption(p, mood, 0));
    expect(removed.project.scenes[0]!.variables.find((x) => x.id === 'v-mood')).toMatchObject({ options: ['noche'], initial: 'noche' });
    const gone = ok(removeOption(p, mood, 1));
    expect(checkIntegrity(gone.project).filter((n) => n.code === 'invalidValue').length).toBeGreaterThan(0);
    expect(refused(removeOption(removed.project, mood, 0))).toBe('lastOption');
  });

  it('set the initial value of a system variable in the fiction', () => {
    const p = marta();
    const c = ok(setSystemInitial(p, 'scene-1', 'system:battery', 80));
    expect(c.project.scenes[0]!.fiction.battery).toBe(80);
    expect(refused(setSystemInitial(p, 'scene-1', 'system:signal', 9))).toBe('invalidEdit');
    expect(undone(c)).toEqual(p);
  });
});
