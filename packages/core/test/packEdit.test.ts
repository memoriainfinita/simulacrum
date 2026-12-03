// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject } from '../src/format/load.ts';
import type { Project } from '../src/model/schema.ts';
import { packFiles, PackFileSchema, type SystemPack } from '../src/model/system.ts';
import { replacePack, setOtherTheme, setPackFields, setPackToken } from '../src/edit/pack.ts';
import { applyPatches } from '../src/edit/tx.ts';
import { moveToTrash, restore } from '../src/edit/trash.ts';
import * as v from 'valibot';
import { structuredCloneJson } from './helpers.ts';

const own: SystemPack = {
  formatVersion: 2,
  id: 'sys-own',
  name: 'Propio',
  author: 'mykl',
  license: 'GPL-3.0-or-later',
  deviceTypes: ['phone'],
  scripts: ['latin'],
  fonts: [
    { family: 'Inter', file: 'app:fonts/inter/Inter.ttf', scripts: ['latin'], license: 'OFL-1.1' },
    { family: 'Mine', file: 'fonts/mine.woff2', scripts: ['latin'], license: 'OFL-1.1' },
  ],
  tokens: {
    color: { background: '#000', surface: '#111', text: '#fff', accent: '#b183f0', danger: '#f44', success: '#4f4', muted: '#888' },
    typography: { body: '400 16px Inter' },
    shape: { radius: '12' },
    motion: { transition: { type: 'none' } },
  },
  components: [],
};

function project(withOwn = true): Project {
  const r = loadProject(fixture);
  if (r.status !== 'ok') throw new Error('fixture');
  const p = structuredCloneJson(r.value) as Project;
  if (withOwn) p.systems[0] = { ...p.systems[0]!, pack: own };
  return p;
}

const sysId = (p: Project) => p.systems[0]!.id;

describe('pack edits', () => {
  it('sets one token as one small patch, and its inverse undoes it', () => {
    const p = project();
    const r = setPackToken(p, sysId(p), 'color', 'accent', '#ff8800');
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.change.patches).toHaveLength(1);
    expect(r.change.patches[0]!.path).toEqual(['systems', 0, 'pack', 'tokens', 'color', 'accent']);
    expect(r.change.project.systems[0]!.pack!.tokens.color.accent).toBe('#ff8800');
    expect(r.change.label).toMatchObject({ code: 'packToken', params: { kind: 'system', role: 'accent' } });
    expect(applyPatches(r.change.project, r.change.inverse)).toEqual(p);
  });

  it('refuses a built-in pack: a copy is made first', () => {
    const p = project(false);
    const r = setPackToken(p, sysId(p), 'color', 'accent', '#ff8800');
    expect(r).toMatchObject({ status: 'refused', notice: { code: 'packNotEditable' } });
  });

  it('refuses a value that could not go into CSS as it is', () => {
    const p = project();
    for (const bad of ['url(x)', '400 16px Inter; color: red', 'expression(1)', '#000}']) {
      expect(setPackToken(p, sysId(p), 'typography', 'body', bad)).toMatchObject({ status: 'refused', notice: { code: 'unsafeValue' } });
    }
  });

  it('takes out a role the pack added, but not one of the six', () => {
    const p = project();
    expect(setPackToken(p, sysId(p), 'color', 'muted', undefined).status).toBe('ok');
    expect(setPackToken(p, sysId(p), 'color', 'accent', undefined)).toMatchObject({ status: 'refused', notice: { code: 'invalidEdit' } });
  });

  it('changes the pack data, the name of the system with it', () => {
    const p = project();
    const r = setPackFields(p, sysId(p), { name: 'Mío', deviceTypes: ['phone', 'tablet'], transition: { type: 'fade', durationUs: 300_000 } });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const s = r.change.project.systems[0]!;
    expect(s.name).toBe('Mío');
    expect(s.pack!.name).toBe('Mío');
    expect(s.pack!.deviceTypes).toEqual(['phone', 'tablet']);
    expect(s.pack!.tokens.motion.transition).toEqual({ type: 'fade', durationUs: 300_000 });
    expect(setPackFields(p, sysId(p), { deviceTypes: ['watch' as never] }).status).toBe('refused');
  });

  it('adds the other theme from its own colours and takes it away', () => {
    const p = project();
    const on = setOtherTheme(p, sysId(p), true);
    expect(on.status).toBe('ok');
    if (on.status !== 'ok') return;
    expect(on.change.project.systems[0]!.pack!.tokens.otherColor).toEqual(own.tokens.color);
    const off = setOtherTheme(on.change.project, sysId(p), false);
    expect(off.status === 'ok' && off.change.project.systems[0]!.pack!.tokens.otherColor).toBeUndefined();
  });
});

describe('replacing a pack on import', () => {
  it('takes the new pack in a new folder, keeps the name and devices, and undoes', () => {
    const p = project();
    const imported: SystemPack = { ...own, id: 'sys-imported', name: 'Otro nombre', author: 'Arte' };
    const r = replacePack(p, sysId(p), imported, 'systems/propio-2');
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const ref = r.change.project.systems[0]!;
    expect(ref).toMatchObject({ id: sysId(p), name: p.systems[0]!.name, path: 'systems/propio-2' });
    expect(ref.pack).toMatchObject({ author: 'Arte', name: p.systems[0]!.name });
    expect(applyPatches(r.change.project, r.change.inverse)).toEqual(p);
    expect(replacePack(p, sysId(p), imported, p.systems[0]!.path).status).toBe('refused');
    expect(replacePack(project(false), sysId(p), imported, 'systems/x')).toMatchObject({ status: 'refused', notice: { code: 'packNotEditable' } });
  });
});

describe('files the app carries', () => {
  it('accepts app: paths, never one that steps out', () => {
    expect(v.is(PackFileSchema, 'app:fonts/inter/Inter.ttf')).toBe(true);
    expect(v.is(PackFileSchema, 'app:../x')).toBe(false);
    expect(v.is(PackFileSchema, 'http://x/y')).toBe(false);
  });

  it('leaves them out of the files the project carries', () => {
    expect(packFiles(own)).toEqual(['fonts/mine.woff2']);
  });
});

describe('an own pack in use, to the trash', () => {
  it('leaves its devices pointing to it; the project still loads, and restoring brings it back', () => {
    const p = project();
    const id = sysId(p);
    expect(p.devices.some((d) => d.profile.systemId === id)).toBe(true);
    const r = moveToTrash(p, { kind: 'system', systemId: id }, 'trash-1', '2026-12-03T00:00:00.000Z');
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    const loaded = loadProject(structuredCloneJson(r.change.project));
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.notices.some((n) => n.code === 'brokenReference')).toBe(true);
    const back = restore(r.change.project, [{ entryId: 'trash-1' }], { next: () => 'x' });
    expect(back.status === 'ok' && back.change.project.systems.map((s) => s.id)).toContain(id);
  });
});
