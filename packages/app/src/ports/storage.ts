// SPDX-License-Identifier: GPL-3.0-or-later
// Project and snapshot in IndexedDB; take logs in OPFS, one file per attempt
// (take, run) and device, appended as the runtime flushes.
import type { Snapshot, Storage } from '@simulacrum/core';

const DB = 'simulacrum';
const STORES = ['projects', 'snapshots'] as const;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function request<T>(store: (typeof STORES)[number], mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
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

async function appendLog(projectId: string, takeId: string, run: number, deviceId: string, lines: string): Promise<void> {
  const file = (await logFile(projectId, takeId, run, deviceId, true))!;
  const writable = await file.createWritable({ keepExistingData: true });
  await writable.seek((await file.getFile()).size);
  await writable.write(lines);
  await writable.close();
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

export const readStoredLog = readLog;

/** `deviceKey`: one snapshot per device of this browser (the device id this window plays). */
export function browserStorage(deviceKey: string): Storage {
  return {
    loadProject: (projectId) => request<unknown>('projects', 'readonly', (s) => s.get(projectId)).then((x) => x ?? null),
    saveProject: (projectId, json) => request<void>('projects', 'readwrite', (s) => s.put(json, projectId)),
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
