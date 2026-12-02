// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, loadProject, type Project, type SystemPack } from '@simulacrum/core';
import movilOscuro from '../src/system/movil-oscuro.json';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { buildArchive, openArchive } from '../src/ports/archive.ts';
import { archivePath, asCopy, backupKey, backupPlan, exportName, liveTakeIds, logOfTakes, metaFromJson, missingMedia, packFiles, recentFirst, type BackupRow } from '../src/ports/projectRules.ts';
import { readZip, writeZip } from '../src/ports/zip.ts';
import { DEFAULT_SETTINGS, languageOf, normalizeSettings } from '../src/settings.ts';
import { comboFor, comboOf, conflicts } from '../src/system/shortcuts.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};

/** The example's media files, as bytes of their own. */
const filesOf = (p: Project) => {
  const files = new Map(p.media.map((m, i) => [m.file, new File([new Uint8Array(100 + i * 50).fill(i + 1)], m.file.split('/').pop()!)]));
  return { read: async (path: string) => files.get(path) ?? null, files };
};

describe('project list', () => {
  it('reads a row from what a project holds, whatever its format', () => {
    const m = metaFromJson('p-1', example, 5);
    expect(m).toMatchObject({ id: 'p-1', name: 'Llamada de Marta', scenes: example.scenes.length, devices: example.devices.length, formatVersion: 1, modified: 5, opened: 5, trash: 0 });
    expect(metaFromJson('x', null, 1)).toMatchObject({ name: 'x', scenes: 0, formatVersion: 0 });
    expect(recentFirst([{ ...m, id: 'a', opened: 1 }, { ...m, id: 'b', opened: 3 }]).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('copies a project under a new id only, with a free name and no trash', () => {
    const p = { ...project(), trash: [{ id: 't', kind: 'media', item: { id: 'm', name: 'x', kind: 'image', file: 'assets/x.png' }, deletedAt: '2026-01-01T00:00:00Z', from: { kind: 'project' } }] } as unknown as Project;
    const copy = asCopy(p, 'p-new', ['Llamada de Marta', 'Llamada de Marta (2)']);
    expect(copy.id).toBe('p-new');
    expect(copy.name).toBe('Llamada de Marta (3)');
    expect(copy.trash).toEqual([]);
    expect(copy.scenes).toBe(p.scenes);
  });

  it('keeps a backup only when the project changed, and the last five', () => {
    const rows: BackupRow[] = [1, 2, 3, 4, 5].map((at) => ({ key: backupKey('p', at), at, json: `v${at}` }));
    expect(backupPlan(rows, 'v5')).toEqual({ add: false, remove: [] });
    expect(backupPlan(rows, 'v6')).toEqual({ add: true, remove: [backupKey('p', 1)] });
    expect(backupPlan([], 'v1')).toEqual({ add: true, remove: [] });
    expect(backupPlan(rows.slice(0, 3), 'v9', 2).remove).toEqual([backupKey('p', 1), backupKey('p', 2)]);
    // Keys sort by time.
    expect(backupKey('p', 99) < backupKey('p', 100)).toBe(true);
  });

  it('takes in only the parts an archive may hold', () => {
    expect(archivePath('project.json')).toBe('project');
    expect(archivePath('assets/a.png')).toBe('asset');
    expect(archivePath('logs/t.1.d.jsonl')).toBe('log');
    expect(archivePath('logs/sub/t.1.d.jsonl')).toBeNull();
    expect(archivePath('systems/x/pack.json')).toBe('system');
    expect(archivePath('other.txt')).toBeNull();
    expect(archivePath('assets/')).toBeNull();
  });

  it('names the exported file after the project, without what file systems refuse', () => {
    expect(exportName('Llamada: "Marta"/2', 'x')).toBe('Llamada Marta 2.simulacrum');
    expect(exportName(' . ', 'proyecto')).toBe('proyecto.simulacrum');
  });

  it('sends with an export the logs of takes still in a scene only', () => {
    const p = project();
    const takes = liveTakeIds(p);
    const take = [...takes][0]!;
    expect(logOfTakes(`${take}.1.dev-phone.jsonl`, takes)).toBe(true);
    expect(logOfTakes(`${take}.x.dev-phone.jsonl`, takes)).toBe(false);
    expect(logOfTakes('gone.1.dev-phone.jsonl', takes)).toBe(false);
  });
});

describe('.simulacrum', () => {
  it('goes out and comes back: project, media stored, logs of live takes, no trash', async () => {
    const p = project();
    const { read, files } = filesOf(p);
    const take = [...liveTakeIds(p)][0]!;
    const logs = [new File(['{"a":1}\n'], `${take}.1.dev-phone.jsonl`), new File(['x\n'], 'gone.1.dev-phone.jsonl')];
    const { blob, missing } = await buildArchive({ ...p, trash: [] }, { read }, logs);
    expect(missing).toEqual([]);
    const names = (await readZip(blob)).map((e) => e.path);
    expect(names).toContain('project.json');
    expect(names).toContain(`logs/${take}.1.dev-phone.jsonl`);
    expect(names).not.toContain('logs/gone.1.dev-phone.jsonl');
    const opened = await openArchive(blob);
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.project.name).toBe(p.name);
    expect(opened.project.formatVersion).toBe(FORMAT_VERSION);
    expect(opened.missing).toEqual([]);
    expect(opened.assets.map((a) => a.path).sort()).toEqual([...files.keys()].sort());
    const first = opened.assets.find((a) => a.path === p.media[0]!.file)!;
    expect(new Uint8Array(await (await first.read()).arrayBuffer())).toEqual(new Uint8Array(await files.get(p.media[0]!.file)!.arrayBuffer()));
  });

  it('says which media are missing, and goes without them', async () => {
    const p = project();
    const { read } = filesOf(p);
    const gone = p.media[1]!.file;
    const { blob, missing } = await buildArchive(p, { read: async (path) => (path === gone ? null : read(path)) }, []);
    expect(missing).toEqual([gone]);
    const opened = await openArchive(blob);
    expect(opened.status === 'ok' && opened.missing).toEqual([p.media[1]!.name]);
    expect(missingMedia(p, new Set(p.media.map((m) => m.file)))).toEqual([]);
  });

  it('migrates an older project, refuses a newer one and tells a broken file apart', async () => {
    const old = await writeZip([{ path: 'project.json', data: new Blob([JSON.stringify(example)]), compress: true }]);
    const opened = await openArchive(old);
    expect(opened.status === 'ok' && opened.migratedFrom).toBe(1);
    const newer = await writeZip([{ path: 'project.json', data: new Blob([JSON.stringify({ ...example, formatVersion: FORMAT_VERSION + 1 })]), compress: true }]);
    expect(await openArchive(newer)).toEqual({ status: 'newer', version: FORMAT_VERSION + 1 });
    expect((await openArchive(new Blob(['no es un zip, pero tiene bastantes bytes']))).status).toBe('notArchive');
    const noProject = await writeZip([{ path: 'assets/a.png', data: new Blob(['x']), compress: false }]);
    expect((await openArchive(noProject)).status).toBe('notArchive');
    const bad = await writeZip([{ path: 'project.json', data: new Blob(['{"formatVersion": 4, "id": 3}']), compress: true }]);
    expect((await openArchive(bad)).status).toBe('invalid');
  });

  it('carries a system pack of its own as pack.json beside its files', async () => {
    const p = project();
    const own = { ...structuredClone(movilOscuro), id: 'sys-own', name: 'Propio', fonts: [{ family: 'Sans', file: 'fonts/sans.woff2', scripts: ['latin'], license: 'OFL-1.1' }] } as SystemPack;
    p.systems = [...p.systems, { id: 'sys-own', name: 'Propio', path: 'systems/propio-1', pack: own }];
    const { read, files } = filesOf(p);
    files.set('systems/propio-1/fonts/sans.woff2', new File([new Uint8Array([1, 2, 3])], 'sans.woff2'));
    const { blob, missing } = await buildArchive(p, { read }, []);
    expect(missing).toEqual([]);
    const entries = await readZip(blob);
    expect(entries.map((e) => e.path)).toEqual(expect.arrayContaining(['systems/propio-1/pack.json', 'systems/propio-1/fonts/sans.woff2']));
    const json = JSON.parse(await (await entries.find((e) => e.path === 'project.json')!.read()).text()) as Project;
    expect(json.systems.every((s) => !('pack' in s))).toBe(true);
    const opened = await openArchive(blob);
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.project.systems.find((s) => s.id === 'sys-own')?.pack?.name).toBe('Propio');
    expect(opened.assets.map((a) => a.path)).toContain('systems/propio-1/fonts/sans.woff2');
    expect(opened.unreadablePacks).toEqual([]);
    expect(packFiles(opened.project)).toEqual(['systems/propio-1/fonts/sans.woff2']);
  });

  it('leaves a pack that does not read as the built-in one, and says so', async () => {
    const p = project();
    const ref = p.systems[0]!;
    const zip = await writeZip([
      { path: 'project.json', data: new Blob([JSON.stringify(p)]), compress: true },
      { path: `${ref.path.replace(/\/+$/, '')}/pack.json`, data: new Blob(['{"formatVersion": 1}']), compress: true },
    ]);
    const opened = await openArchive(zip);
    if (opened.status !== 'ok') throw new Error(opened.status);
    expect(opened.unreadablePacks).toEqual([ref.name]);
    expect(opened.project.systems[0]?.pack).toBeUndefined();
  });

  it('goes out as ZIP64 when it must', async () => {
    const p = project();
    const { read } = filesOf(p);
    const { blob } = await buildArchive(p, { read }, [], { zip64At: 100, zip64Entries: 2 });
    const opened = await openArchive(blob);
    expect(opened.status).toBe('ok');
  });
});

describe('settings', () => {
  it('takes the default for anything unknown or broken', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ theme: 'purple', textScale: 7, language: 'en', reduceMotion: 'yes', shortcuts: { undo: 'Ctrl+U', bad: 3 }, previewFps: 60 })).toEqual({
      ...DEFAULT_SETTINGS,
      language: 'en',
      shortcuts: { undo: 'Ctrl+U' },
      previewFps: 60,
    });
  });

  it('picks the interface language', () => {
    expect(languageOf({ language: 'system' }, 'es-ES')).toBe('es');
    expect(languageOf({ language: 'system' }, 'fr-FR')).toBe('en');
    expect(languageOf({ language: 'en' }, 'es-ES')).toBe('en');
  });
});

describe('shortcuts', () => {
  const key = (k: string, code: string, mods: Partial<KeyboardEvent> = {}) => ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

  it('writes a key press as a combination, by the key’s place for letters and brackets', () => {
    expect(comboOf(key('z', 'KeyZ', { ctrlKey: true }))).toBe('Ctrl+Z');
    expect(comboOf(key('Z', 'KeyZ', { metaKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Z');
    expect(comboOf(key('y', 'KeyZ', { ctrlKey: true }))).toBe('Ctrl+Z');
    expect(comboOf(key('+', 'BracketRight', { ctrlKey: true }))).toBe('Ctrl+]');
    expect(comboOf(key('Control', 'ControlLeft', { ctrlKey: true }))).toBeNull();
    expect(comboOf(key(' ', 'Space'))).toBe('Space');
  });

  it('uses the combination chosen, and finds a clash in the same group or the general one', () => {
    expect(comboFor('undo', {})).toBe('Ctrl+Z');
    expect(comboFor('undo', { undo: 'Ctrl+U' })).toBe('Ctrl+U');
    expect(conflicts('newScreen', 'Ctrl+Z', {})).toEqual(['undo']);
    expect(conflicts('duplicateElement', 'Ctrl+D', {})).toEqual([]);
    expect(conflicts('fitMap', 'Ctrl+D', {})).toEqual(['duplicateScreen']);
  });
});
