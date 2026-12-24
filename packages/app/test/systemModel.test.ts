// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Project, type SystemPack } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { packOfRef } from '../src/system/packs.ts';
import { componentsOf, copyOf, duplicatePack, freeFolder, importPack, packEntries, packWarnings, sameName, shownName, statesOf } from '../src/editor/systemModel.ts';
import { builtinPack } from '../src/system/packs.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};

let n = 0;
const ids = { next: () => `id-${++n}` };

describe('packs of the Sistema panel', () => {
  it('lists the project systems with their uses; a built-in one is read only', () => {
    const p = project();
    const [first] = packEntries(p);
    expect(first).toMatchObject({ key: p.systems[0]!.id, editable: false, uses: p.devices.filter((d) => d.profile.systemId === p.systems[0]!.id).length });
  });

  it('keeps the components to a type and in the order of board I', () => {
    const pack = packEntries(project())[0]!.pack;
    expect(componentsOf(pack, 'all').map((c) => c.role)).toEqual(['statusBar', 'navigation', 'appIcon', 'notification', 'dialog', 'keyboard', 'call', 'lockScreen']);
    expect(componentsOf(pack, 'desktop')).toEqual([]);
  });

  it('shows Encima only for a component that declares PC', () => {
    expect(statesOf({ deviceTypes: ['phone'] })).toEqual(['rest', 'pressed', 'dismissed']);
    expect(statesOf({ deviceTypes: ['phone', 'pc'] })).toEqual(['rest', 'hover', 'pressed', 'dismissed']);
  });

  it('finds a folder neither the project nor the app uses', () => {
    const p = project();
    expect(freeFolder(p, 'Móvil oscuro')).toBe('systems/movil-oscuro-2');
    expect(freeFolder(p, 'Mío')).toBe('systems/mio');
  });
});

describe('Duplicar para editar', () => {
  it('a copy of a built-in pack names the app fonts and draws with them', () => {
    const p = project();
    const entry = packEntries(p)[0]!;
    const copy = copyOf(p, entry, 'Móvil oscuro (copia)', ids);
    expect(copy.files).toEqual([]);
    expect(copy.ref.pack!.fonts.map((f) => f.file)).toEqual(entry.pack.fonts.map((f) => `app:${f.file}`));
    expect(copy.ref.pack!.name).toBe('Móvil oscuro (copia)');
    // The copy is named by the project: the built-in names in other languages stay behind.
    expect(copy.ref.pack!.localizedNames).toBeUndefined();
    // Located in the project, the fonts stay the app's: packFileUrl resolves them next to the app.
    expect(packOfRef(copy.ref)!.fonts.map((f) => f.file)).toEqual(copy.ref.pack!.fonts.map((f) => f.file));
  });

  it('a copy of an own pack carries its files to the new folder, in one step', async () => {
    const p = project();
    const own: SystemPack = { ...packEntries(p)[0]!.pack, fonts: [{ family: 'Mine', file: 'fonts/mine.ttf', scripts: ['latin'], license: 'OFL-1.1' }] };
    p.systems[0] = { ...p.systems[0]!, path: 'systems/mio', pack: own };
    const entry = packEntries(p)[0]!;
    expect(entry.editable).toBe(true);
    const copy = copyOf(p, entry, 'Mío (copia)', ids);
    expect(copy.files).toEqual([['systems/mio/fonts/mine.ttf', 'systems/mio-copia/fonts/mine.ttf']]);
    const stored = new Map<string, Blob>([['systems/mio/fonts/mine.ttf', new Blob(['x'])]]);
    const files = {
      read: async (path: string) => (stored.has(path) ? new File([stored.get(path)!], 'f') : null),
      write: async (path: string, data: Blob) => void stored.set(path, data),
      has: async (path: string) => stored.has(path),
    };
    const r = await duplicatePack(p, copy, files);
    expect(r.status).toBe('ok');
    expect(stored.has('systems/mio-copia/fonts/mine.ttf')).toBe(true);
    if (r.status === 'ok') expect(r.change.project.systems.at(-1)!.name).toBe('Mío (copia)');
  });
});

describe('importing a pack', () => {
  const own = (p: Project): Project => {
    const pack: SystemPack = { ...packEntries(p)[0]!.pack, fonts: [{ family: 'Mine', file: 'fonts/mine.ttf', scripts: ['latin'], license: 'OFL-1.1' }] };
    p.systems[0] = { ...p.systems[0]!, name: 'Mío', path: 'systems/mio', pack };
    return p;
  };
  const store = () => {
    const stored = new Map<string, Blob>();
    return { stored, write: async (path: string, data: Blob) => void stored.set(path, data) };
  };

  it('warns of the roles a declared type lacks, fonts with no licence and languages no font writes', () => {
    const p = project();
    const pack: SystemPack = { ...packEntries(p)[0]!.pack, deviceTypes: ['phone', 'pc'], fonts: [{ family: 'Free', file: 'fonts/f.ttf', scripts: ['latin'], license: '' }] };
    p.scenes[0] = { ...p.scenes[0]!, locale: 'ja' };
    const w = packWarnings(pack, p);
    expect(w.missingRoles.map((m) => m.type)).toEqual(['pc']);
    expect(w.missingRoles[0]!.roles).toContain('window');
    expect(w.unlicensed).toEqual(['Free']);
    expect(w.uncovered).toEqual(['ja']);
  });

  it('as a copy: a new folder, its files, a name of its own and a fresh pack id', async () => {
    const p = own(project());
    const files = store();
    const incoming: SystemPack = { ...p.systems[0]!.pack!, id: 'theirs', name: 'Mío' };
    expect(sameName(p, ' mío ')?.id).toBe(p.systems[0]!.id);
    const { result, id } = await importPack(p, incoming, new Map([['fonts/mine.ttf', new Blob(['x'])]]), null, ids, files);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const ref = result.change.project.systems.find((s) => s.id === id)!;
    expect(ref).toMatchObject({ name: 'Mío (2)', path: 'systems/mio-2' });
    expect(ref.pack!.id).not.toBe('theirs');
    expect([...files.stored.keys()]).toEqual(['systems/mio-2/fonts/mine.ttf']);
  });

  it('in place of the existing one: same system, a new folder, the old files kept', async () => {
    const p = own(project());
    const files = store();
    const { result, id } = await importPack(p, { ...p.systems[0]!.pack!, name: 'Otro', author: 'Arte' }, new Map([['fonts/mine.ttf', new Blob(['y'])]]), p.systems[0]!, ids, files);
    expect(id).toBe(p.systems[0]!.id);
    expect(result.status === 'ok' && result.change.project.systems[0]).toMatchObject({ name: 'Mío', path: 'systems/mio-2', pack: { author: 'Arte', name: 'Mío' } });
  });
});

describe('names of the systems', () => {
  const built = builtinPack('systems/movil-claro');
  const pack = built?.status === 'ok' ? built.value : null;
  it('a built-in pack shows its name in the interface language, whatever the project recorded', () => {
    expect(pack).not.toBeNull();
    const ref = { name: 'Móvil claro' };
    expect(shownName(ref, pack, 'en-US')).toBe('Light phone');
    expect(shownName(ref, pack, 'es')).toBe('Móvil claro');
    expect(shownName(ref, pack, 'fr')).toBe('Móvil claro');
  });
  it('an own pack shows the name the project gave it', () => {
    expect(shownName({ name: 'Mi móvil', pack: { ...pack!, name: 'Mi móvil' } }, null, 'en')).toBe('Mi móvil');
  });
  it('every built-in pack has its English and Spanish names', () => {
    for (const path of ['systems/movil-claro', 'systems/movil-oscuro', 'systems/escritorio-oscuro', 'systems/consola-angular']) {
      const r = builtinPack(path);
      expect(r?.status).toBe('ok');
      if (r?.status === 'ok') expect(Object.keys(r.value.localizedNames ?? {}).sort()).toEqual(['en', 'es']);
    }
  });
});
