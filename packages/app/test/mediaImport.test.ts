// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { importFiles, kindOf, replaceFile, type ImportDeps, type Probe } from '../src/editor/mediaImport.ts';
import { createStore } from '../src/editor/store.ts';
import type { MediaStore, StoredFile } from '../src/ports/mediaFiles.ts';

const project = (): Project => {
  const r = loadProject(JSON.parse(JSON.stringify(example)));
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};

function memoryStore(): MediaStore & { files: Map<string, Blob> } {
  const files = new Map<string, Blob>();
  return {
    files,
    url: async (p) => (files.has(p) ? `mem:${p}` : null),
    read: async (p) => (files.has(p) ? new File([files.get(p)!], p) : null),
    async write(p, data) {
      if (files.has(p)) throw new Error('exists');
      files.set(p, data);
    },
    has: async (p) => files.has(p),
    list: async (folder) => [...files.entries()].filter(([p]) => p.startsWith(`${folder}/`)).map(([path, b]): StoredFile => ({ path, size: b.size, lastModified: 0 })),
    remove: async (p) => void files.delete(p),
  };
}

/** Files whose content says how they decode: "bad" fails, "nodur" has no duration. */
const probe = async (file: File, kind: Probe['kind']): Promise<Probe> => {
  const text = await file.text();
  if (text.startsWith('bad')) throw new Error('decode');
  if (kind === 'image') return { kind, width: 10, height: 20 };
  if (kind === 'sound') return text.startsWith('nodur') ? { kind } : { kind, durationUs: 1_000_000, peaks: [0.5] };
  if (kind === 'video') return { kind, width: 4, height: 4, durationUs: 2_000_000, thumb: new Blob(['frame']) };
  return { kind };
};

function setup(free: number | null = null) {
  let n = 0;
  const store = createStore({ project: project(), sceneId: 'scene-1', storage: { saveProject: async () => {} }, ids: { next: () => `m-new${++n}` } });
  const files = memoryStore();
  let persisted = 0;
  const deps: ImportDeps = {
    store,
    files,
    probe,
    hash: async (b) => (await b.text()).padEnd(64, '0').slice(0, 64).replace(/[^0-9a-f]/g, 'f'),
    freeBytes: async () => free,
    persist: async () => void persisted++,
  };
  return { store, files, deps, persisted: () => persisted };
}

const file = (name: string, content: string, type = '') => new File([content], name, { type });

describe('media import', () => {
  it('tells the kind by extension, and a WebM of sound is a sound', () => {
    expect(kindOf({ name: 'Foto.JPG', type: '' })).toBe('image');
    expect(kindOf({ name: 'voz.webm', type: 'audio/webm' })).toBe('sound');
    expect(kindOf({ name: 'clip.webm', type: 'video/webm' })).toBe('video');
    expect(kindOf({ name: 'foto.heic', type: 'image/heic' })).toBeNull();
  });

  it('imports a batch in one step; reports what is rejected, repeated or without duration', async () => {
    const { store, files, deps, persisted } = setup();
    const r = await importFiles(deps, [file('fondo.png', 'a1'), file('foto.heic', 'a2'), file('roto.png', 'bad'), file('fondo.png', 'a1'), file('voz.ogg', 'nodur'), file('clip.webm', 'b2', 'video/webm')]);
    expect(r.added).toEqual(['m-new1', 'm-new2', 'm-new3']);
    expect(r.rejected).toEqual([
      { name: 'foto.heic', reason: 'format' },
      { name: 'roto.png', reason: 'decode' },
    ]);
    expect(r.duplicates).toEqual([{ name: 'fondo.png', mediaId: 'm-new1' }]);
    expect(r.noDuration).toEqual(['voz']);
    expect(store.history.value.done).toHaveLength(1);
    const added = store.project.value.media.slice(-3);
    expect(added.map((m) => [m.name, m.kind, m.file])).toEqual([
      ['fondo', 'image', 'assets/m-new1-1.png'],
      ['voz', 'sound', 'assets/m-new2-1.ogg'],
      ['clip', 'video', 'assets/m-new3-1.webm'],
    ]);
    expect(added[0]).toMatchObject({ width: 10, height: 20, bytes: 2 });
    expect([...files.files.keys()].sort()).toEqual(['assets/m-new1-1.png', 'assets/m-new2-1.ogg', 'assets/m-new3-1.webm', 'cache/assets/m-new3-1.webm.thumb']);
    expect(persisted()).toBe(1);

    // Importing the same file again selects the one there.
    const again = await importFiles(deps, [file('otra.png', 'a1')]);
    expect(again).toMatchObject({ added: [], duplicates: [{ name: 'otra.png', mediaId: 'm-new1' }] });
    expect(store.history.value.done).toHaveLength(1);
  });

  it('stops at the free space and says how much is missing', async () => {
    const { deps, store } = setup(5);
    const r = await importFiles(deps, [file('a.png', 'aaa'), file('b.png', 'bbbb')]);
    expect(r.added).toEqual(['m-new1']);
    expect(r.rejected).toEqual([{ name: 'b.png', reason: 'space', missingBytes: 2 }]);
    expect(store.project.value.media.at(-1)!.name).toBe('a');
  });

  it('replaces with a new file of the same kind, and undo goes back to the old one', async () => {
    const { deps, store, files } = setup();
    await files.write('assets/m-photo-1.png', new Blob(['x']));
    const before = store.project.value.media.find((m) => m.id === 'm-photo')!.file;
    const r = await replaceFile(deps, 'm-photo', file('nueva.webp', 'c3'));
    expect(r).toEqual({ status: 'ok', noDuration: false });
    const m = store.project.value.media.find((x) => x.id === 'm-photo')!;
    expect(m).toMatchObject({ name: 'Foto de Marta', file: 'assets/m-photo-2.webp', width: 10 });
    store.undo();
    expect(store.project.value.media.find((x) => x.id === 'm-photo')!.file).toBe(before);
    expect(files.files.has('assets/m-photo-2.webp')).toBe(true);
    expect(await replaceFile(deps, 'm-photo', file('clip.webm', 'c4', 'video/webm'))).toEqual({ status: 'rejected', rejection: { name: 'clip.webm', reason: 'kind' } });
  });
});
