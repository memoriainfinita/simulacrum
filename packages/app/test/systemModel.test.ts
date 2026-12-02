// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Project, type SystemPack } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { packOfRef } from '../src/system/packs.ts';
import { componentsOf, copyOf, duplicatePack, freeFolder, packEntries, statesOf } from '../src/editor/systemModel.ts';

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
    expect(componentsOf(pack, 'all').map((c) => c.role)).toEqual(['statusBar', 'navigation', 'notification', 'keyboard', 'call', 'lockScreen']);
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
