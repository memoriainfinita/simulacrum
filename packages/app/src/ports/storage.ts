// SPDX-License-Identifier: GPL-3.0-or-later
// Projects, their list and their backups, and the actor's snapshot in
// IndexedDB; take logs in OPFS, one file per attempt (take, run) and device,
// appended as the runtime flushes.
import type { Snapshot, Storage } from '@simulacrum/core';
import { metaFromJson, type ProjectMeta } from './projectRules.ts';

const DB = 'simulacrum';
const STORES = ['projects', 'snapshots', 'meta', 'backups'] as const;
export type StoreName = (typeof STORES)[number];

/**
 * Version 2 adds the list of projects (`meta`) and their backups. A project
 * saved before then gets its row in the list from what it holds, so it shows
 * among the recent ones; a copy kept aside because it did not load does not.
 */
export function openDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      if (e.oldVersion >= 1 && e.oldVersion < 2) {
        const tx = req.transaction!;
        const meta = tx.objectStore('meta');
        const now = Date.now();
        const cursor = tx.objectStore('projects').openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          const id = String(c.key);
          if (!id.includes('~')) meta.put({ ...metaFromJson(id, c.value, now), example: id === 'project-marta' }, id);
          c.continue();
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Another tab still holds version 1 open: it closes on versionchange (below), so this waits a moment.
    req.onblocked = () => {};
  }).then((db) => {
    db.onversionchange = () => db.close();
    return db;
  });
}

async function request<T>(store: StoreName, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function logsDir(projectId: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    let dir = await navigator.storage.getDirectory();
    for (const name of ['projects', projectId, 'logs']) dir = await dir.getDirectoryHandle(name, { create });
    return dir;
  } catch (e) {
    if (!create && e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

async function logFile(projectId: string, takeId: string, run: number, deviceId: string, create: boolean): Promise<FileSystemFileHandle | null> {
  const dir = await logsDir(projectId, create);
  if (!dir) return null;
  try {
    return await dir.getFileHandle(`${takeId}.${run}.${deviceId}.jsonl`, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

/**
 * One write at a time per file, also across tabs: each writable works on its
 * own copy, so of two at once only the last to close would stay.
 */
function appendLog(projectId: string, takeId: string, run: number, deviceId: string, lines: string): Promise<void> {
  return navigator.locks.request(`simulacrum-log:${projectId}/${takeId}.${run}.${deviceId}`, async () => {
    const file = (await logFile(projectId, takeId, run, deviceId, true))!;
    const writable = await file.createWritable({ keepExistingData: true });
    await writable.seek((await file.getFile()).size);
    await writable.write(lines);
    await writable.close();
  });
}

async function readLog(projectId: string, takeId: string, run: number, deviceId: string): Promise<string | null> {
  const file = await logFile(projectId, takeId, run, deviceId, false);
  return file ? (await file.getFile()).text() : null;
}

/** One device's log of one attempt at a take, as kept in this browser. */
export interface StoredLog {
  run: number;
  deviceId: string;
  bytes: number;
  /** Last write, in ms since the epoch. */
  modifiedMs: number;
}

/** The logs of a take kept in this browser, every attempt and device. */
export async function listLogs(projectId: string, takeId: string): Promise<StoredLog[]> {
  const dir = await logsDir(projectId, false);
  if (!dir) return [];
  const out: StoredLog[] = [];
  const prefix = `${takeId}.`;
  for await (const [name, handle] of (dir as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (handle.kind !== 'file' || !name.startsWith(prefix)) continue;
    const m = /^(\d+)\.(.+)\.jsonl$/.exec(name.slice(prefix.length));
    if (!m) continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    out.push({ run: Number(m[1]), deviceId: m[2]!, bytes: file.size, modifiedMs: file.lastModified });
  }
  return out.sort((a, b) => a.run - b.run || (a.deviceId < b.deviceId ? -1 : 1));
}

/** Deletes every log of these takes (a take or a scene deleted for good). */
export async function removeLogs(projectId: string, takeIds: readonly string[]): Promise<void> {
  const dir = await logsDir(projectId, false);
  if (!dir || takeIds.length === 0) return;
  const names: string[] = [];
  for await (const [name] of (dir as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (takeIds.some((id) => name.startsWith(`${id}.`) && /^\d+\./.test(name.slice(id.length + 1)))) names.push(name);
  }
  for (const name of names) await dir.removeEntry(name);
}

export { request };
export const readStoredLog = readLog;

/** Every log file of a project, for its export. */
export async function allLogs(projectId: string): Promise<File[]> {
  const dir = await logsDir(projectId, false);
  if (!dir) return [];
  const out: File[] = [];
  for await (const [, handle] of (dir as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (handle.kind === 'file') out.push(await (handle as FileSystemFileHandle).getFile());
  }
  return out;
}

/** Writes a whole log file (an imported project's). */
export async function writeLogFile(projectId: string, name: string, data: Blob): Promise<void> {
  const dir = (await logsDir(projectId, true))!;
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await data.stream().pipeTo(out);
}

/**
 * Saves a project and its row in the list in one transaction: the list never
 * says something the project does not.
 */
export async function saveProjectAndMeta(projectId: string, json: unknown, extra: Partial<ProjectMeta> = {}): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['projects', 'meta'], 'readwrite');
      const meta = tx.objectStore('meta');
      const old = meta.get(projectId);
      old.onsuccess = () => {
        const now = Date.now();
        const prev = old.result as ProjectMeta | undefined;
        meta.put({ ...metaFromJson(projectId, json, now), opened: prev?.opened ?? now, example: prev?.example ?? false, ...extra }, projectId);
        tx.objectStore('projects').put(json, projectId);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** `deviceKey`: one snapshot per device of this browser (the device id this window plays). */
export function browserStorage(deviceKey: string): Storage {
  return {
    loadProject: (projectId) => request<unknown>('projects', 'readonly', (s) => s.get(projectId)).then((x) => x ?? null),
    saveProject: (projectId, json) => saveProjectAndMeta(projectId, json),
    appendLog,
    readLog,
    saveSnapshot: (snapshot: Snapshot) => request<void>('snapshots', 'readwrite', (s) => s.put(snapshot, deviceKey)),
    loadSnapshot: () => request<Snapshot | undefined>('snapshots', 'readonly', (s) => s.get(deviceKey)).then((x) => x ?? null),
  };
}

/** Keeps only the logs: the editor's rehearsal records its attempts and never touches the snapshot. */
export const logStorage: Storage = {
  loadProject: async () => null,
  saveProject: async () => {},
  appendLog,
  readLog,
  saveSnapshot: async () => {},
  loadSnapshot: async () => null,
};

/** Keeps nothing: the editor's previews must not touch the snapshot or the logs of the real device. */
export const noStorage: Storage = {
  loadProject: async () => null,
  saveProject: async () => {},
  appendLog: async () => {},
  readLog: async () => null,
  saveSnapshot: async () => {},
  loadSnapshot: async () => null,
};
