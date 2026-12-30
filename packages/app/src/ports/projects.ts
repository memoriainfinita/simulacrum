// SPDX-License-Identifier: GPL-3.0-or-later
// The projects kept in this browser (board O): the list, opening, copies,
// backups, import and export. Each project lives in IndexedDB (its
// project.json and its row in the list) and in OPFS under projects/<id>/
// (media, cache and take logs).
import { createScene, FORMAT_VERSION, loadProject, loadSystemPack, uniqueName, type Device, type Fiction, type Project } from '@simulacrum/core';

type SystemRef = Project['systems'][number];
import { buildArchive, openArchive, type OpenedArchive } from './archive.ts';
import { outOfSpace } from './files.ts';
import { copyMissing, opfsMediaStore } from './mediaFiles.ts';
import { asCopy, backupKey, backupPlan, backupRange, newProjectId, projectFiles, recentFirst, type BackupRow, type ProjectMeta } from './projectRules.ts';
import { systemFiles } from '../system/packs.ts';
import { allLogs, openDb, request, saveProjectAndMeta, writeLogFile, type StoreName } from './storage.ts';

export type { ProjectMeta } from './projectRules.ts';

async function inTx<T>(stores: StoreName[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T> | T): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const value = await run(tx);
    await done;
    return value;
  } finally {
    db.close();
  }
}

const req = <T,>(r: IDBRequest): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  });

export async function listProjects(): Promise<ProjectMeta[]> {
  return recentFirst(await request<ProjectMeta[]>('meta', 'readonly', (s) => s.getAll()));
}

export const getMeta = (id: string) => request<ProjectMeta | undefined>('meta', 'readonly', (s) => s.get(id));
export const readProjectJson = (id: string) => request<unknown>('projects', 'readonly', (s) => s.get(id)).then((x) => x ?? null);

/** Reads and validates a stored project. */
export async function readProject(id: string): Promise<ReturnType<typeof loadProject> | null> {
  const json = await readProjectJson(id);
  return json === null ? null : loadProject(json);
}

export async function markOpened(id: string): Promise<void> {
  await inTx(['meta'], 'readwrite', async (tx) => {
    const s = tx.objectStore('meta');
    const m = await req<ProjectMeta | undefined>(s.get(id));
    if (m) s.put({ ...m, opened: Date.now() }, id);
  });
}

/** Keeps how the project was on opening it (see `backupPlan`). */
export async function keepBackup(id: string, json: unknown): Promise<void> {
  const current = JSON.stringify(json);
  await inTx(['backups'], 'readwrite', async (tx) => {
    const s = tx.objectStore('backups');
    const range = IDBKeyRange.bound(...backupRange(id));
    const keys = await req<IDBValidKey[]>(s.getAllKeys(range));
    const values = await req<{ at: number; project: unknown }[]>(s.getAll(range));
    const rows: BackupRow[] = values.map((v, i) => ({ key: String(keys[i]), at: v.at, json: JSON.stringify(v.project) }));
    const plan = backupPlan(rows, current);
    for (const k of plan.remove) s.delete(k);
    if (plan.add) {
      const at = Math.max(Date.now(), (rows.at(-1)?.at ?? 0) + 1);
      s.put({ projectId: id, at, project: json }, backupKey(id, at));
    }
  });
}

export interface BackupInfo {
  key: string;
  at: number;
  name: string;
  scenes: number;
}

export async function listBackups(id: string): Promise<BackupInfo[]> {
  const range = IDBKeyRange.bound(...backupRange(id));
  return inTx(['backups'], 'readonly', async (tx) => {
    const s = tx.objectStore('backups');
    const keys = await req<IDBValidKey[]>(s.getAllKeys(range));
    const values = await req<{ at: number; project: { name?: string; scenes?: unknown[] } }[]>(s.getAll(range));
    return values.map((v, i) => ({ key: String(keys[i]), at: v.at, name: v.project?.name ?? '', scenes: v.project?.scenes?.length ?? 0 })).reverse();
  });
}

/** Files the backups of a project point to: the sweep of unused files leaves them. */
export async function backupFiles(id: string): Promise<Set<string>> {
  const range = IDBKeyRange.bound(...backupRange(id));
  const values = await request<{ project: unknown }[]>('backups', 'readonly', (s) => s.getAll(range));
  const out = new Set<string>();
  for (const v of values) {
    const p = v.project as { media?: { file?: unknown }[]; systems?: unknown[]; trash?: { kind?: string; item?: { file?: unknown } }[] };
    for (const m of p?.media ?? []) if (typeof m.file === 'string') out.add(m.file);
    for (const e of p?.trash ?? []) if (e.kind === 'media' && typeof e.item?.file === 'string') out.add(e.item.file);
    // A backup is not validated here: a pack that does not read leaves no files to keep.
    const systems = [...(p?.systems ?? []), ...(p?.trash ?? []).filter((e) => e.kind === 'system').map((e) => e.item)];
    for (const s of systems) for (const f of safeSystemFiles(s)) out.add(f);
  }
  return out;
}

async function projectsDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (await navigator.storage.getDirectory()).getDirectoryHandle('projects', { create });
  } catch {
    return null;
  }
}

/**
 * Makes a project under an id of its own: if it fails halfway, the files
 * written go too. Nothing would list them, and they would take up the space.
 */
async function making<T>(id: string, make: () => Promise<T>): Promise<T> {
  const before = await (await projectsDir(false))?.getDirectoryHandle(id).then(() => true, () => false);
  try {
    return await make();
  } catch (e) {
    if (!before) await (await projectsDir(false))?.removeEntry(id, { recursive: true }).catch(() => {});
    throw e;
  }
}

async function copyFiles(fromId: string, toId: string, paths: readonly string[]): Promise<void> {
  const from = opfsMediaStore(fromId);
  const to = opfsMediaStore(toId);
  for (const path of paths) {
    const file = await from.read(path).catch(() => null);
    if (file && !(await to.has(path))) await to.write(path, file);
  }
}

async function takenNames(): Promise<string[]> {
  return (await listProjects()).map((m) => m.name);
}

/** "Duplicar": a copy under another id, with its media; without the trash or the logs. */
export async function duplicateProject(id: string): Promise<string> {
  const loaded = await readProject(id);
  if (!loaded || loaded.status !== 'ok') throw new Error('unreadable');
  const newId = newProjectId();
  const copy = asCopy(loaded.value, newId, await takenNames());
  return making(newId, async () => {
    await copyFiles(id, newId, projectFiles(copy));
    await saveProjectAndMeta(newId, copy, { opened: Date.now(), example: (await getMeta(id))?.example ?? false });
    return newId;
  });
}

/** "Recuperar": a backup opened as a project of its own, beside the one it came from. */
export async function recoverBackup(id: string, key: string, suffix: (name: string) => string): Promise<string> {
  const value = await request<{ project: unknown } | undefined>('backups', 'readonly', (s) => s.get(key));
  if (!value) throw new Error('gone');
  const loaded = loadProject(value.project);
  if (loaded.status !== 'ok') throw new Error('unreadable');
  const newId = newProjectId();
  const copy = asCopy({ ...loaded.value, name: suffix(loaded.value.name) }, newId, await takenNames());
  copy.trash = loaded.value.trash;
  return making(newId, async () => {
    await copyFiles(id, newId, [
      ...new Set([
        ...projectFiles(copy),
        ...copy.trash.flatMap((e) => (e.kind === 'media' ? [(e.item as { file: string }).file] : e.kind === 'system' ? systemFiles(e.item as Project['systems'][number]) : [])),
      ]),
    ]);
    await saveProjectAndMeta(newId, copy, { opened: Date.now() });
    return newId;
  });
}

/**
 * The built-in example, opened as a copy of this browser's own (board O, "Abrir como copia"), with the
 * attempts it ships (2026-12-28). Its media are copied here only for playing it at once (`media`); the
 * editor copies them itself once it is drawn, with the progress in sight.
 */
export async function createExampleCopy(example: Project, exampleBase: string, media?: (done: number, of: number) => void): Promise<string> {
  const newId = newProjectId();
  const copy = asCopy(example, newId, await takenNames());
  return making(newId, async () => {
    for (const r of copy.scenes.flatMap((s) => s.takes.flatMap((t) => t.recordings))) {
      if (!r.file.startsWith('logs/')) continue;
      try {
        const res = await fetch(new URL(r.file, exampleBase));
        if (res.ok && !res.headers.get('content-type')?.startsWith('text/html')) await writeLogFile(newId, r.file.slice('logs/'.length), await res.blob());
      } catch {
        // Not served there: the copy has no recorded attempt, as a project that never played.
      }
    }
    if (media) await copyMissing(opfsMediaStore(newId), copy, exampleBase, media).catch(() => []);
    await saveProjectAndMeta(newId, copy, { opened: Date.now(), example: true });
    return newId;
  });
}

export interface NewProject {
  name: string;
  device: Device;
  sceneName: string;
  firstScreenName: string;
  locale: string;
  fiction: Fiction;
  system: SystemRef;
}

/** "Nuevo proyecto": one device and one scene with an empty map. */
export async function createProject(spec: NewProject, ids: { next(): string }): Promise<string> {
  const id = newProjectId();
  const empty: Project = { formatVersion: FORMAT_VERSION, id, name: spec.name, systems: [spec.system], media: [], devices: [spec.device], scenes: [], trash: [] };
  const r = createScene(empty, { id: ids.next(), name: spec.sceneName, locale: spec.locale, fiction: spec.fiction, flows: [{ deviceId: spec.device.id, from: 'empty' }], firstScreenName: spec.firstScreenName }, ids);
  if (r.status !== 'ok') throw new Error(r.notice.code);
  const project = { ...r.change.project, name: uniqueName(spec.name, await takenNames()) };
  await saveProjectAndMeta(id, project, { opened: Date.now() });
  return id;
}

/** "Eliminar": the project, its backups and its files in this browser. */
export async function removeProject(id: string): Promise<void> {
  await inTx(['projects', 'meta', 'backups'], 'readwrite', (tx) => {
    tx.objectStore('projects').delete(id);
    tx.objectStore('meta').delete(id);
    tx.objectStore('backups').delete(IDBKeyRange.bound(...backupRange(id)));
  });
  const dir = await projectsDir(false);
  await dir?.removeEntry(id, { recursive: true }).catch(() => {});
}

/** The .simulacrum of a stored project. */
export async function exportProject(id: string): Promise<{ blob: Blob; name: string; missing: string[] }> {
  const loaded = await readProject(id);
  if (!loaded || loaded.status !== 'ok') throw new Error('unreadable');
  const built = await buildArchive(loaded.value, opfsMediaStore(id), await allLogs(id).catch(() => []));
  return { ...built, name: loaded.value.name };
}

export type Imported = Exclude<OpenedArchive, { status: 'ok' }> | { status: 'ok'; id: string; name: string; copied: boolean; migratedFrom?: number; missing: string[]; unreadablePacks: string[] };

/**
 * Takes an archive in. A project whose id is already here comes in as a copy;
 * a name already taken gets "(2)". Media that fail their check count as missing;
 * without space for them all, nothing comes in.
 */
export async function importArchive(blob: Blob): Promise<Imported> {
  const opened = await openArchive(blob);
  if (opened.status !== 'ok') return opened;
  const existing = await listProjects();
  const copied = existing.some((m) => m.id === opened.project.id);
  const id = copied ? newProjectId() : opened.project.id;
  const project = asCopy(opened.project, id, existing.map((m) => m.name));
  return making(id, () => bringIn(opened, project, copied));
}

async function bringIn(opened: Extract<OpenedArchive, { status: 'ok' }>, project: Project, copied: boolean): Promise<Imported> {
  const id = project.id;
  const files = opfsMediaStore(id);
  const missing = [...opened.missing];
  for (const entry of opened.assets) {
    try {
      if (!(await files.has(entry.path))) await files.write(entry.path, await entry.read());
    } catch (e) {
      if (outOfSpace(e)) throw e;
      const m = project.media.find((x) => x.file === entry.path);
      const s = project.systems.find((x) => systemFiles(x).includes(entry.path));
      if (m) missing.push(m.name);
      else if (s && !missing.includes(s.name)) missing.push(s.name);
    }
  }
  for (const entry of opened.logs) {
    try {
      await writeLogFile(id, entry.path.slice('logs/'.length), await entry.read());
    } catch (e) {
      if (outOfSpace(e)) throw e;
      // A broken log is left out: the take keeps its other attempts.
    }
  }
  await saveProjectAndMeta(id, project, { opened: Date.now() });
  const result: Imported = { status: 'ok', id, name: project.name, copied, missing, unreadablePacks: opened.unreadablePacks };
  if (opened.migratedFrom !== undefined) result.migratedFrom = opened.migratedFrom;
  return result;
}

/** Space this site uses and may use, if the browser says. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage.estimate();
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  } catch {
    return null;
  }
}

/** "Borrar caché": thumbnails and waveforms of every project, made again when needed. */
export async function clearCaches(): Promise<void> {
  const dir = await projectsDir(false);
  if (!dir) return;
  for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== 'directory') continue;
    await (h as FileSystemDirectoryHandle).removeEntry('cache', { recursive: true }).catch(() => {});
    void name;
  }
}

/** "Cambiar nombre": a name another project has gets "(2)". */
export async function renameProject(id: string, name: string): Promise<string> {
  const loaded = await readProject(id);
  if (!loaded || loaded.status !== 'ok') throw new Error('unreadable');
  const others = (await listProjects()).filter((m) => m.id !== id).map((m) => m.name);
  const next = { ...loaded.value, name: uniqueName(name, others) };
  await saveProjectAndMeta(id, next);
  return next.name;
}

/** Projects another tab is editing now: renaming or deleting them there would be lost or break that tab. */
export async function projectsInUse(): Promise<Set<string>> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return new Set();
  const state = await locks.query().catch(() => ({ held: [] as LockInfo[] }));
  return new Set((state.held ?? []).map((l) => l.name ?? '').filter((n) => n.startsWith('simulacrum-project-')).map((n) => n.slice('simulacrum-project-'.length)));
}

/** Files of a system entry read from a backup, if its pack validates. */
function safeSystemFiles(entry: unknown): string[] {
  const e = entry as { path?: unknown; pack?: unknown } | null;
  if (typeof e?.path !== 'string' || e.pack === undefined) return [];
  const r = loadSystemPack(e.pack);
  return r.status === 'ok' ? systemFiles({ id: '', name: '', path: e.path, pack: r.value }) : [];
}
