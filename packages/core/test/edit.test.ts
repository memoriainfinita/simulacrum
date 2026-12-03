// SPDX-License-Identifier: GPL-3.0-or-later
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { checkIntegrity } from '../src/format/integrity.ts';
import { cutForPurge, emptyHistory, jumpTo, record, redo, undo, type EditResult, type History } from '../src/edit/history.ts';
import { uniqueName } from '../src/edit/names.ts';
import { create, createDevice, createScene, duplicate, move, remove, update } from '../src/edit/ops.ts';
import { setDeviceSystem } from '../src/edit/device.ts';
import { mapPositions } from '../src/analysis/map.ts';
import { filesOf, moveToTrash, planRestore, purge, restore } from '../src/edit/trash.ts';
import { applyPatches, Tx } from '../src/edit/tx.ts';
import { usages } from '../src/edit/usages.ts';
import { checkLogFlow, flowFingerprint } from '../src/log/fingerprint.ts';
import { newLog } from '../src/log/inputLog.ts';
import { ProjectSchema, type Project } from '../src/model/schema.ts';
import type { IdSource } from '../src/ports.ts';
import { Driver, marta, phone } from './helpers.ts';

const counter = (prefix = 'n'): IdSource => {
  let n = 0;
  return { next: () => `${prefix}-${++n}` };
};

/** Every edit leaves a project that loads; returns the change. */
function ok(r: EditResult) {
  if (r.status !== 'ok') throw new Error(`refused: ${JSON.stringify(r.notice)}`);
  const parsed = v.safeParse(ProjectSchema, r.change.project);
  if (!parsed.success) throw new Error(`invalid project: ${JSON.stringify(parsed.issues[0]?.path?.map((p) => p.key))}`);
  return r.change;
}

const refused = (r: EditResult) => (r.status === 'refused' ? r.notice.code : 'ok');
const undone = (change: { project: Project; inverse: Parameters<typeof applyPatches>[1] }) => applyPatches(change.project, change.inverse);

const phoneScreen = (screenId: string) => ({ kind: 'screen' as const, sceneId: 'scene-1', deviceId: 'dev-phone', screenId });
const element = (screenId: string, elementId: string) => ({ kind: 'element' as const, sceneId: 'scene-1', deviceId: 'dev-phone', screenId, elementId });

describe('patches', () => {
  it('apply without touching the original and undo exactly', () => {
    const p = marta();
    const before = JSON.stringify(p);
    const tx = new Tx(p);
    tx.set(['name'], 'Otro').insert(['media'], 0, { id: 'm-x', name: 'x', kind: 'image', file: 'x.png' }).move(['media'], 0, 2).remove(['scenes', 0, 'takes'], 1).unset(['scenes', 0, 'takes', 0, 'durationUs']);
    expect(JSON.stringify(p)).toBe(before);
    expect(tx.value.name).toBe('Otro');
    expect(applyPatches(tx.value, tx.inverse)).toEqual(p);
    expect(applyPatches(p, tx.patches)).toEqual(tx.value);
  });
});

describe('edits', () => {
  it('changes fields, checks them against the model, and undoes', () => {
    const p = marta();
    const c = ok(update(p, element('s-lock', 'e-clock'), { frame: { x: 10, y: 20, w: 100, h: 40 } }));
    expect(c.label).toMatchObject({ code: 'update', params: { kind: 'element', id: 'e-clock' } });
    expect(undone(c)).toEqual(p);
    expect(refused(update(p, element('s-lock', 'e-clock'), { frame: { x: 1 } }))).toBe('invalidEdit');
    expect(refused(update(p, element('s-lock', 'e-clock'), { id: 'other' }))).toBe('fieldNotEditable');
    expect(refused(update(p, element('s-lock', 'nope'), { name: 'x' }))).toBe('notFound');
  });

  it('creates, reorders and removes rules', () => {
    const p = marta();
    const rule = { id: 'r-new', event: { type: 'tap' }, actions: [{ type: 'back' }] };
    const parent = { kind: 'participant' as const, sceneId: 'scene-1', deviceId: 'dev-phone' };
    const added = ok(create(p, parent, 'rule', rule, 0));
    expect(added.project.scenes[0]!.participants[0]!.rules[0]!.id).toBe('r-new');
    expect(refused(create(added.project, parent, 'rule', rule))).toBe('duplicateId');
    const ref = { kind: 'rule' as const, sceneId: 'scene-1', deviceId: 'dev-phone', ruleId: 'r-new' };
    const moved = ok(move(added.project, ref, 99));
    expect(moved.project.scenes[0]!.participants[0]!.rules.at(-1)!.id).toBe('r-new');
    const gone = ok(remove(moved.project, ref));
    expect(gone.project).toEqual(p);
    expect(refused(remove(p, phoneScreen('s-call')))).toBe('useTrash');
  });

  it('duplicates a screen with new ids inside and a free name', () => {
    const p = marta();
    const c = ok(duplicate(p, phoneScreen('s-call'), counter()));
    const screens = c.project.scenes[0]!.participants[0]!.screens;
    const copy = screens[2]!;
    expect(copy.name).toBe('Llamada (2)');
    expect(copy.id).not.toBe('s-call');
    expect(copy.elements.map((e) => e.id)).not.toContain('e-accept');
    expect(checkIntegrity(c.project).filter((n) => n.code === 'duplicateId')).toEqual([]);
    expect(undone(c)).toEqual(p);
  });

  it('a copied scene gets its own take ids and no recordings, so logs and files never mix', () => {
    const p = marta();
    p.scenes[0]!.takes[0]!.recordings.push({ deviceId: 'dev-phone', file: 'logs/take-1-0-dev-phone.jsonl' });
    const c = ok(duplicate(p, { kind: 'scene', sceneId: 'scene-1' }, counter()));
    const [original, copy] = c.project.scenes;
    expect(copy!.takes.map((t) => t.id).some((id) => original!.takes.some((t) => t.id === id))).toBe(false);
    const trashed = ok(moveToTrash(c.project, { kind: 'scene', sceneId: copy!.id }, 't-copy', 'now'));
    expect(filesOf(trashed.project.trash[0]!)).toEqual([]);
  });

  it('lists inside an item are edited item by item, and the project only changes its name', () => {
    const p = marta();
    const participant = { kind: 'participant' as const, sceneId: 'scene-1', deviceId: 'dev-phone' };
    expect(refused(update(p, participant, { screens: [] }))).toBe('fieldNotEditable');
    expect(ok(update(p, { kind: 'project' }, { name: 'Rodaje' })).project.name).toBe('Rodaje');
    expect(refused(update(p, { kind: 'project' }, { formatVersion: 2 }))).toBe('fieldNotEditable');
  });

  it('names copies with the next free number', () => {
    expect(uniqueName('Llamada', ['Llamada', 'Llamada (2)'])).toBe('Llamada (3)');
    expect(uniqueName('Llamada (2)', ['Llamada', 'Llamada (2)'])).toBe('Llamada (3)');
    expect(uniqueName('Nueva', ['Llamada'])).toBe('Nueva');
  });

  it('creates a scene with an empty map and a copied flow, and copied variables', () => {
    const p = marta();
    const c = ok(
      createScene(
        p,
        {
          id: 'scene-2',
          name: 'Escena 1',
          locale: 'es-ES',
          fiction: p.scenes[0]!.fiction,
          flows: [
            { deviceId: 'dev-phone', from: { sceneId: 'scene-1' } },
            { deviceId: 'dev-laptop', from: 'empty' },
          ],
          firstScreenName: 'Pantalla 1',
          copyVariablesFrom: 'scene-1',
        },
        counter(),
      ),
    );
    const scene = c.project.scenes[1]!;
    expect(scene.name).toBe('Escena 1 (2)');
    expect(scene.participants[0]!.screens.map((s) => s.id)).toEqual(p.scenes[0]!.participants[0]!.screens.map((s) => s.id));
    expect(scene.participants[1]!.screens).toHaveLength(1);
    expect(scene.participants[1]!.startScreenId).toBe(scene.participants[1]!.screens[0]!.id);
    expect(scene.variables).toEqual(p.scenes[0]!.variables);
  });
});

describe('devices and the map', () => {
  it('adds a device with an empty map or a copy of the flows of another device', () => {
    const p = marta();
    const base = p.devices[0]!;
    const empty = ok(createDevice(p, { device: { ...base, id: 'dev-new' }, sceneId: 'scene-1', start: 'empty', firstScreenName: 'Pantalla 1' }, counter()));
    const added = empty.project.scenes[0]!.participants.at(-1)!;
    expect(empty.project.devices.at(-1)!.name).toBe('Móvil de Ana (2)');
    expect(added).toMatchObject({ deviceId: 'dev-new', startScreenId: added.screens[0]!.id });

    const copied = ok(createDevice(p, { device: { ...base, id: 'dev-copy', name: 'Móvil B' }, sceneId: 'scene-1', start: { fromDeviceId: 'dev-phone' }, firstScreenName: 'P' }, counter()));
    const copy = copied.project.scenes[0]!.participants.at(-1)!;
    expect({ ...copy, deviceId: 'dev-phone' }).toEqual(p.scenes[0]!.participants[0]);
    expect(undone(copied)).toEqual(p);
  });

  it('a built-in pack the project does not use yet joins it with the device that uses it', () => {
    const p = marta();
    const desk = { id: 'sys-escritorio-oscuro', name: 'Escritorio oscuro', path: 'systems/escritorio-oscuro' };
    const base = { ...p.devices[0]!, id: 'dev-pc', type: 'pc' as const, profile: { ...p.devices[0]!.profile, systemId: desk.id } };
    const made = ok(createDevice(p, { device: base, sceneId: 'scene-1', start: 'empty', firstScreenName: 'P', system: desk }, counter()));
    expect(made.project.systems.at(-1)).toEqual(desk);
    expect(undone(made)).toEqual(p);
    const switched = ok(setDeviceSystem(p, 'dev-phone', desk.id, desk));
    expect(switched.project.systems.map((s) => s.id)).toContain(desk.id);
    expect(switched.project.devices[0]!.profile.systemId).toBe(desk.id);
    expect(undone(switched)).toEqual(p);
    expect(refused(setDeviceSystem(p, 'dev-phone', 'nope'))).toBe('notFound');
    expect(refused(setDeviceSystem(p, 'dev-phone', p.devices[0]!.profile.systemId))).toBe('invalidEdit');
  });

  it('keeps saved map positions and places the rest beside the screen before', () => {
    const p = marta();
    const moved = ok(update(p, phoneScreen('s-call'), { map: { x: 500, y: 200 } })).project;
    const pos = mapPositions(moved.scenes[0]!.participants[0]!, 300);
    expect(pos['s-lock']).toEqual({ x: 0, y: 0, saved: false });
    expect(pos['s-call']).toEqual({ x: 500, y: 200, saved: true });
    expect(pos['s-chat']).toEqual({ x: 800, y: 200, saved: false });
    // Moving a node is not a change to what plays.
    expect(flowFingerprint(phone(moved), 'take-1')).toBe(flowFingerprint(phone(p), 'take-1'));
  });
});

describe('history', () => {
  it('merges one gesture into one step, undoes, redoes and jumps', () => {
    let p = marta();
    const original = p;
    let h: History = emptyHistory();
    for (const x of [1, 2, 3]) {
      const c = ok(update(p, element('s-lock', 'e-clock'), { frame: { x, y: 0, w: 10, h: 10 } }));
      h = record(h, c, 'drag-1');
      p = c.project;
    }
    const renamed = ok(update(p, phoneScreen('s-lock'), { name: 'Bloqueo 2' }));
    h = record(h, renamed);
    p = renamed.project;
    expect(h.done).toHaveLength(2);

    let r = undo(h, p)!;
    r = undo(r.history, r.project)!;
    expect(r.project).toEqual(original);
    r = redo(r.history, r.project)!;
    expect(r.project.scenes[0]!.participants[0]!.screens[0]!.elements[0]!.frame.x).toBe(3);

    const back = jumpTo(h, p, 0);
    expect(back.project).toEqual(original);
    expect(jumpTo(back.history, back.project, 2).project).toEqual(p);

    // A new edit after undoing drops what could be redone.
    const other = ok(update(back.project, phoneScreen('s-chat'), { name: 'Mensajes' }));
    expect(record(back.history, other, 'drag-1').undone).toEqual([]);
  });
});

describe('trash', () => {
  it('keeps the start screen until another one is chosen', () => {
    expect(refused(moveToTrash(marta(), phoneScreen('s-lock'), 't-1', '2026-11-25T10:00:00Z'))).toBe('startScreenInUse');
  });

  it('a deleted device takes its flows; undo and restore bring them back', () => {
    const p = marta();
    const c = ok(moveToTrash(p, { kind: 'device', deviceId: 'dev-laptop' }, 't-1', '2026-11-25T10:00:00Z'));
    expect(c.project.devices.map((d) => d.id)).toEqual(['dev-phone']);
    expect(c.project.scenes[0]!.participants.map((x) => x.deviceId)).toEqual(['dev-phone']);
    expect(undone(c)).toEqual(p);

    const back = ok(restore(c.project, [{ entryId: 't-1' }], counter()));
    expect(back.project.trash).toEqual([]);
    expect(back.project.devices).toEqual(p.devices);
    expect(back.project.scenes[0]!.participants).toEqual(p.scenes[0]!.participants);
  });

  it('plans a restore: what it needs from the trash and names in use', () => {
    let p = marta();
    p = ok(moveToTrash(p, { kind: 'media', mediaId: 'm-ring' }, 't-media', 'now')).project;
    p = ok(
      createScene(p, { id: 'scene-x', name: 'Escena 1', locale: 'es-ES', fiction: marta().scenes[0]!.fiction, flows: [], firstScreenName: 'P' }, counter()),
    ).project;
    p = ok(moveToTrash(p, { kind: 'scene', sceneId: 'scene-1' }, 't-scene', 'now')).project;
    p = ok(update(p, { kind: 'scene', sceneId: 'scene-x' }, { name: 'Escena 1' })).project;
    const [plan] = planRestore(p, ['t-scene']);
    expect(plan).toMatchObject({ kind: 'scene', requires: ['t-media'], nameTaken: true, suggestedName: 'Escena 1 (2)', needsTarget: false });

    const back = ok(restore(p, [{ entryId: 't-scene' }, { entryId: 't-media' }], counter()));
    expect(back.project.scenes.map((s) => s.name)).toEqual(['Escena 1', 'Escena 1 (2)']);
    expect(back.project.media.map((m) => m.id)).toContain('m-ring');
    expect(checkIntegrity(back.project).filter((n) => n.code === 'brokenReference')).toEqual([]);
  });

  it('a screen whose device is in the trash comes back with it, or goes to another flow', () => {
    let p = marta();
    p = ok(moveToTrash(p, phoneScreen('s-call'), 't-screen', 'now')).project;
    p = ok(moveToTrash(p, { kind: 'device', deviceId: 'dev-phone' }, 't-device', 'now')).project;
    expect(planRestore(p, ['t-screen'])[0]).toMatchObject({ requires: ['t-device'], needsTarget: false });

    const both = ok(restore(p, [{ entryId: 't-screen' }, { entryId: 't-device' }], counter()));
    expect(both.project.scenes[0]!.participants.find((x) => x.deviceId === 'dev-phone')!.screens.map((s) => s.id)).toContain('s-call');

    expect(refused(restore(p, [{ entryId: 't-screen' }], counter()))).toBe('restoreNeedsTarget');
    const moved = ok(restore(p, [{ entryId: 't-screen', target: { sceneId: 'scene-1', deviceId: 'dev-laptop' } }], counter()));
    const desk = moved.project.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')!;
    expect(desk.screens.map((s) => s.name)).toEqual(['Escritorio', 'Llamada']);
  });

  it('a scene whose device is in the trash asks for the device too', () => {
    let p = marta();
    p = ok(createScene(p, { id: 'scene-x', name: 'Otra', locale: 'es-ES', fiction: p.scenes[0]!.fiction, flows: [], firstScreenName: 'P' }, counter())).project;
    p = ok(moveToTrash(p, { kind: 'scene', sceneId: 'scene-1' }, 't-scene', 'now')).project;
    p = ok(moveToTrash(p, { kind: 'device', deviceId: 'dev-phone' }, 't-device', 'now')).project;
    expect(planRestore(p, ['t-scene'])[0]!.requires).toEqual(['t-device']);
    const back = ok(restore(p, [{ entryId: 't-scene' }, { entryId: 't-device' }], counter()));
    expect(back.project.scenes.find((s) => s.id === 'scene-1')!.participants.map((x) => x.deviceId).sort()).toEqual(['dev-laptop', 'dev-phone']);
  });

  it('does not restore an entry that does not fit the model', () => {
    const p = marta();
    p.trash.push({ id: 't-bad', kind: 'media', deletedAt: 'now', origin: {}, item: { id: 'm-bad', name: 'x' } });
    expect(refused(restore(p, [{ entryId: 't-bad' }], counter()))).toBe('invalidEdit');
  });

  it('deleting for good gives the files to free and cuts the history at the trash', () => {
    let p = marta();
    let h = emptyHistory();
    const trashed = ok(moveToTrash(p, { kind: 'media', mediaId: 'm-clip' }, 't-1', 'now'));
    h = record(h, trashed);
    const renamed = ok(update(trashed.project, phoneScreen('s-chat'), { name: 'Mensajes' }));
    h = record(h, renamed);
    p = renamed.project;

    const r = purge(p, 'all');
    expect(r.files).toEqual(['assets/clip.webm']);
    expect(r.project.trash).toEqual([]);
    const cut = cutForPurge(h);
    expect(cut.done).toHaveLength(1);
    expect(undo(cut, r.project)!.project.scenes[0]!.participants[0]!.screens[2]!.name).toBe('Chat');
  });
});

describe('usages', () => {
  it('says where a medium, a screen and a variable are used', () => {
    const p = marta();
    const ring = usages(p, { kind: 'media', id: 'm-ring' });
    expect(ring.length).toBeGreaterThan(0);
    expect(ring.every((u) => u.sceneId === 'scene-1' && u.deviceId === 'dev-phone')).toBe(true);
    const call = usages(p, { kind: 'screen', sceneId: 'scene-1', deviceId: 'dev-phone', id: 's-chat' });
    expect(call.some((u) => u.field === 'screenId')).toBe(true);
    expect(usages(p, { kind: 'variable', sceneId: 'scene-1', id: 'v-answered' }).some((u) => u.field === 'variables')).toBe(true);
    expect(usages(p, { kind: 'device', id: 'dev-laptop' }).map((u) => u.field)).toContain('from');
  });
});

describe('flow fingerprint', () => {
  it('changes when the flow changes, not when something is renamed', () => {
    const p = marta();
    const base = flowFingerprint(phone(p), 'take-1');
    const renamed = ok(update(p, phoneScreen('s-call'), { name: 'Otra' })).project;
    expect(flowFingerprint(phone(renamed), 'take-1')).toBe(base);
    const edited = ok(update(p, element('s-lock', 'e-clock'), { frame: { x: 1, y: 1, w: 1, h: 1 } })).project;
    expect(flowFingerprint(phone(edited), 'take-1')).not.toBe(base);

    const header = newLog(new Driver(phone(p)).state, phone(p)).header;
    expect(checkLogFlow(phone(p), header)).toBeNull();
    expect(checkLogFlow(phone(edited), header)?.code).toBe('logProjectChanged');
  });
});
