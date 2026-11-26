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

async function logFile(projectId: string, takeId: string, run: number, deviceId: string, create: boolean): Promise<FileSystemFileHandle | null> {
  try {
    let dir = await navigator.storage.getDirectory();
    for (const name of ['projects', projectId, 'logs']) dir = await dir.getDirectoryHandle(name, { create });
    return await dir.getFileHandle(`${takeId}.${run}.${deviceId}.jsonl`, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && e.name === 'NotFoundError') return null;
    throw e;
  }
}

/** `deviceKey`: one snapshot per device of this browser (the device id this window plays). */
export function browserStorage(deviceKey: string): Storage {
  return {
    loadProject: (projectId) => request<unknown>('projects', 'readonly', (s) => s.get(projectId)).then((x) => x ?? null),
    saveProject: (projectId, json) => request<void>('projects', 'readwrite', (s) => s.put(json, projectId)),
    async appendLog(projectId, takeId, run, deviceId, lines) {
      const file = (await logFile(projectId, takeId, run, deviceId, true))!;
      const writable = await file.createWritable({ keepExistingData: true });
      await writable.seek((await file.getFile()).size);
      await writable.write(lines);
      await writable.close();
    },
    async readLog(projectId, takeId, run, deviceId) {
      const file = await logFile(projectId, takeId, run, deviceId, false);
      return file ? (await file.getFile()).text() : null;
    },
    saveSnapshot: (snapshot: Snapshot) => request<void>('snapshots', 'readwrite', (s) => s.put(snapshot, deviceKey)),
    loadSnapshot: () => request<Snapshot | undefined>('snapshots', 'readonly', (s) => s.get(deviceKey)).then((x) => x ?? null),
  };
}

/** Keeps nothing: the editor's previews must not touch the snapshot or the logs of the real device. */
export const noStorage: Storage = {
  loadProject: async () => null,
  saveProject: async () => {},
  appendLog: async () => {},
  readLog: async () => null,
  saveSnapshot: async () => {},
  loadSnapshot: async () => null,
};
