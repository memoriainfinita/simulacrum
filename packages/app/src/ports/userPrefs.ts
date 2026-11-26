// SPDX-License-Identifier: GPL-3.0-or-later
// What belongs to the person using this browser, not to a project: the
// editor's layouts and, later, the settings. A database of its own, apart from
// the projects and snapshots, so neither can get in the other's way.

const DB = 'simulacrum-user';
const STORE = 'prefs';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export const readPref = (key: string): Promise<unknown> => run<unknown>('readonly', (s) => s.get(key));
export const writePref = (key: string, value: unknown): Promise<void> => run<void>('readwrite', (s) => s.put(value, key));
