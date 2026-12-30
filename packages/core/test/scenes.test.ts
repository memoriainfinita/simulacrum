// SPDX-License-Identifier: GPL-3.0-or-later
// Block 9: scenes and devices (boards AT, AF, AM, AH, BC, AY).
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { resizeDevice } from '../src/edit/device.ts';
import type { EditResult } from '../src/edit/history.ts';
import { addToScene, createScene } from '../src/edit/ops.ts';
import { moveToTrash, planRestore, removeFromScene, restore } from '../src/edit/trash.ts';
import { v2to3 } from '../src/format/v3.ts';
import { fieldText } from '../src/engine/view.ts';
import { createContext } from '../src/engine/context.ts';
import { checkIntegrity } from '../src/format/integrity.ts';
import { ProjectSchema } from '../src/model/schema.ts';
import type { IdSource } from '../src/ports.ts';
import { Driver, marta, phone, S, structuredCloneJson } from './helpers.ts';

const Z = 500_000;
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

describe('format 3', () => {
  it('fills the new simulation settings and the network operator, also in the trash', () => {
    const doc = structuredCloneJson(fixture) as unknown as Record<string, never>;
    const device = structuredCloneJson((fixture as { devices: unknown[] }).devices[0]);
    const scene = structuredCloneJson((fixture as { scenes: unknown[] }).scenes[0]);
    const withTrash = { ...doc, formatVersion: 2, trash: [{ id: 't', kind: 'device', deletedAt: 'x', origin: {}, item: { device, participants: [] } }, { id: 't2', kind: 'scene', deletedAt: 'x', origin: {}, item: scene }] };
    const out = v2to3.project(withTrash as never) as never as {
      devices: { simulation: Record<string, unknown> & { hiddenGesture: { sizePx: number } } }[];
      scenes: { fiction: { carrier: string } }[];
      trash: { item: { device?: { simulation: { flashUs: number } }; fiction?: { carrier: string } } }[];
    };
    expect(out.devices[0]!.simulation).toMatchObject({ flashUs: 120_000, scripted: true, autoStartDelayUs: 0, hiddenGesture: { sizePx: 64 } });
    expect(out.scenes[0]!.fiction.carrier).toBe('');
    expect(out.trash[0]!.item.device!.simulation.flashUs).toBe(120_000);
    expect(out.trash[1]!.item.fiction!.carrier).toBe('');
  });
});

describe('scenes', () => {
  it('refuses to delete the last scene', () => {
    const r = moveToTrash(marta(), { kind: 'scene', sceneId: 'scene-1' }, 't', 'now');
    expect(r.status === 'refused' && r.notice.code).toBe('lastScene');
  });

  it('a copied flow brings the variables and messages it uses', () => {
    const p = marta();
    const next = ok(createScene(p, { id: 'scene-2', name: 'Dos', locale: 'es-ES', fiction: p.scenes[0]!.fiction, flows: [{ deviceId: 'dev-phone', from: { sceneId: 'scene-1' } }], firstScreenName: 'Inicio' }, ids()));
    const scene = next.scenes[1]!;
    expect(scene.variables.length).toBeGreaterThan(0);
    expect(scene.messages.map((m) => m.id).sort()).toEqual(['msg-arrived', 'msg-read']);
  });
});

describe('participation', () => {
  it('takes a flow out of a scene to the trash and back', () => {
    const p = marta();
    const out = ok(removeFromScene(p, 'scene-1', 'dev-laptop', 't-flow', 'now'));
    expect(out.scenes[0]!.participants.map((x) => x.deviceId)).toEqual(['dev-phone']);
    expect(out.devices.some((d) => d.id === 'dev-laptop')).toBe(true);
    expect(planRestore(out, ['t-flow'])[0]).toMatchObject({ kind: 'flow', name: p.devices.find((d) => d.id === 'dev-laptop')!.name, requires: [] });
    const back = ok(restore(out, [{ entryId: 't-flow' }], ids()));
    expect(back.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop')).toEqual(p.scenes[0]!.participants.find((x) => x.deviceId === 'dev-laptop'));
    expect(back.trash).toEqual([]);
  });

  it('a flow whose device is in the trash asks for the device', () => {
    let p = ok(removeFromScene(marta(), 'scene-1', 'dev-laptop', 't-flow', 'now'));
    p = ok(moveToTrash(p, { kind: 'device', deviceId: 'dev-laptop' }, 't-dev', 'now'));
    expect(planRestore(p, ['t-flow'])[0]!.requires).toEqual(['t-dev']);
    const back = ok(restore(p, [{ entryId: 't-flow' }, { entryId: 't-dev' }], ids()));
    expect(back.scenes[0]!.participants.filter((x) => x.deviceId === 'dev-laptop')).toHaveLength(1);
  });

  it('refuses to restore a flow over the device already in the scene', () => {
    let p = ok(removeFromScene(marta(), 'scene-1', 'dev-laptop', 't-flow', 'now'));
    p = ok(addToScene(p, 'scene-1', 'dev-laptop', 'empty', 'Inicio', ids()));
    const r = restore(p, [{ entryId: 't-flow' }], ids());
    expect(r.status === 'refused' && r.notice.code).toBe('alreadyInScene');
  });

  it('adds a device of the project to a scene, empty or copied with what it uses', () => {
    let p = marta();
    p = ok(createScene(p, { id: 'scene-2', name: 'Dos', locale: 'es-ES', fiction: p.scenes[0]!.fiction, flows: [], firstScreenName: 'Inicio' }, ids()));
    const empty = ok(addToScene(p, 'scene-2', 'dev-laptop', 'empty', 'Inicio', ids()));
    expect(empty.scenes[1]!.participants[0]!.screens.map((s) => s.name)).toEqual(['Inicio']);
    const copied = ok(addToScene(p, 'scene-2', 'dev-phone', { sceneId: 'scene-1' }, 'Inicio', ids()));
    expect(copied.scenes[1]!.participants[0]!.screens).toHaveLength(4);
    expect(copied.scenes[1]!.messages.length).toBeGreaterThan(0);
    const again = addToScene(copied, 'scene-2', 'dev-phone', 'empty', 'Inicio', ids());
    expect(again.status === 'refused' && again.notice.code).toBe('alreadyInScene');
  });
});

describe('device profile', () => {
  it('fits the elements of every flow to a new size in the same step', () => {
    const p = marta();
    const out = ok(resizeDevice(p, 'dev-phone', { width: 780, height: 1688, orientation: 'portrait' }, true));
    expect(out.devices[0]!.profile).toMatchObject({ width: 780, height: 1688 });
    const clock = out.scenes[0]!.participants[0]!.screens[0]!.elements[0]!;
    expect(clock.frame).toEqual({ x: 0, y: 240, w: 780, h: 160 });
  });

  it('keeps the elements where they are when asked', () => {
    const out = ok(resizeDevice(marta(), 'dev-phone', { width: 844, height: 390, orientation: 'landscape' }, false));
    expect(out.scenes[0]!.participants[0]!.screens[0]!.elements[0]!.frame).toEqual({ x: 0, y: 120, w: 390, h: 80 });
  });
});

describe('simulation settings', () => {
  it('without scripted typing writes what is typed', () => {
    const p = marta();
    p.devices[0]!.simulation.scripted = false;
    const d = new Driver(phone(p), { takeId: 'take-2' });
    d.at(Z + 2 * S);
    d.tap(Z + 2 * S, 'e-conv');
    for (const k of ['h', 'o', 'l', 'a', 'Backspace']) d.key(Z + 2 * S + 1, k);
    expect(fieldText(d.ctx, d.state, 'e-conv')).toBe('hol');
  });

  it('a device starts with its own battery in the scene', () => {
    const p = marta();
    p.scenes[0]!.participants[0]!.system = { battery: 12 };
    const ctx = createContext(p, 'scene-1', 'dev-phone');
    expect(ctx.variables.get('system:battery')!.initial).toBe(12);
    expect(createContext(p, 'scene-1', 'dev-laptop').variables.get('system:battery')!.initial).toBe(p.scenes[0]!.fiction.battery);
  });
});

describe('a copied flow brings its orders (2026-12-29)', () => {
  const withOrder = () => {
    const p = marta();
    const scene = p.scenes[0]!;
    scene.commands.push({ id: 'cmd-x', name: 'X' }, { id: 'cmd-unused', name: 'Unused' });
    scene.participants.find((x) => x.deviceId === 'dev-phone')!.rules.push({ id: 'r-x', event: { type: 'remoteCommand', commandId: 'cmd-x' }, actions: [] });
    return p;
  };
  const copy = (p: ReturnType<typeof marta>, flows: Parameters<typeof createScene>[1]['flows']) =>
    ok(createScene(p, { id: 'scene-b', name: 'B', locale: 'es', fiction: p.scenes[0]!.fiction, flows, firstScreenName: 'x' }, ids()));

  it('to a new scene: the ones its rules answer, no others', () => {
    const p = copy(withOrder(), [{ deviceId: 'dev-phone', from: { sceneId: 'scene-1' } }]);
    const names = p.scenes[1]!.commands.map((c) => c.id);
    expect(names).toContain('cmd-x');
    expect(names).not.toContain('cmd-unused');
    expect(checkIntegrity(p).filter((n) => n.code === 'brokenReference' && n.params['kind'] !== 'device')).toEqual([]);
  });

  it('to a scene that already has one with that name: it gets "(2)"', () => {
    const p = copy(withOrder(), [{ deviceId: 'dev-laptop', from: 'empty' }]);
    const target = p.scenes[1]!;
    target.commands.push({ id: 'cmd-other', name: 'X' });
    const out = ok(addToScene(p, 'scene-b', 'dev-phone', { sceneId: 'scene-1' }, 'x', ids()));
    expect(out.scenes[1]!.commands.find((c) => c.id === 'cmd-x')).toEqual({ id: 'cmd-x', name: 'X (2)' });
    expect(checkIntegrity(out).filter((n) => n.code === 'brokenReference' && n.params['kind'] !== 'device')).toEqual([]);
  });
});
