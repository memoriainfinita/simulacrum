// SPDX-License-Identifier: GPL-3.0-or-later
// Where media bytes come from: files inside the project archive (`assets/...`).
// In the browser they live in OPFS, under projects/<id>/; the built-in example
// is also served over HTTP, which is where the editor's copy takes its files
// from the first time.
//
// A file is never written over: replacing a medium writes a new path, so the
// URLs handed out for a path stay right, and undo still finds the old file.
// Files nothing points to any more are swept when the project opens.
import type { Project } from '@simulacrum/core';
import { systemFiles } from '../system/packs.ts';

export interface MediaFiles {
  /** URL usable by <img>, <video> and fetch, or null if the file is missing. */
  url(path: string): Promise<string | null>;
}

export interface StoredFile {
  path: string;
  size: number;
  lastModified: number;
}

/** The project's files, read and written: the editor's side of MediaFiles. */
export interface MediaStore extends MediaFiles {
  read(path: string): Promise<File | null>;
  /** Writes a new file, streaming it. A path already written is refused. */
  write(path: string, data: Blob): Promise<void>;
  has(path: string): Promise<boolean>;
  /** Files under a folder (`assets`, `cache`), with their path from the project's root. */
  list(folder: string): Promise<StoredFile[]>;
  remove(path: string): Promise<void>;
}

/** Files served next to the app (the built-in example). */
export function httpMediaFiles(base: string): MediaFiles {
  return { url: async (path) => new URL(path, base).href };
}

const split = (path: string) => {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.' && p !== '..');
  return { dirs: parts.slice(0, -1), name: parts.at(-1) ?? '' };
};

const notFound = (e: unknown) => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');

/** A file handle under <root>/<projectId>/ in OPFS. */
export async function opfsHandle(root: string, projectId: string, path: string, create = false): Promise<FileSystemFileHandle> {
  const { dirs, name } = split(path);
  let d = await navigator.storage.getDirectory();
  for (const p of [root, projectId, ...dirs]) d = await d.getDirectoryHandle(p, { create });
  return d.getFileHandle(name, { create });
}

/**
 * Files of a project stored in OPFS, under `root` (`projects` for the
 * editor's, `received` for what a device was sent). URLs are blob URLs kept
 * for the session.
 */
export function opfsMediaStore(projectId: string, root = 'projects'): MediaStore {
  const cache = new Map<string, Promise<string | null>>();
  const dir = async (dirs: readonly string[], create: boolean) => {
    let d = await navigator.storage.getDirectory();
    for (const p of [root, projectId, ...dirs]) d = await d.getDirectoryHandle(p, { create });
    return d;
  };
  const handle = (path: string, create = false) => opfsHandle(root, projectId, path, create);
  const read = async (path: string) => {
    try {
      return await (await handle(path)).getFile();
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  };
  return {
    url(path) {
      let found = cache.get(path);
      if (!found) {
        found = read(path).then(
          (f) => (f ? URL.createObjectURL(f) : null),
          () => null,
        );
        cache.set(path, found);
        // A missing file may be written later (the example's copy): ask again next time.
        void found.then((u) => u === null && cache.delete(path));
      }
      return found;
    },
    read,
    async write(path, data) {
      if (await read(path)) throw new Error(`already written: ${path}`);
      const file = await handle(path, true);
      try {
        const out = await file.createWritable();
        await data.stream().pipeTo(out);
      } catch (e) {
        // Half a file is worse than none: the next import starts clean.
        await this.remove(path).catch(() => {});
        throw e;
      }
    },
    has: async (path) => (await read(path)) !== null,
    async list(folder) {
      const out: StoredFile[] = [];
      const walk = async (d: FileSystemDirectoryHandle, at: string) => {
        for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) {
          const path = `${at}/${name}`;
          if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, path);
          else {
            const f = await (h as FileSystemFileHandle).getFile();
            out.push({ path, size: f.size, lastModified: f.lastModified });
          }
        }
      };
      try {
        await walk(await dir(split(`${folder}/x`).dirs, false), folder);
      } catch (e) {
        if (!notFound(e)) throw e;
      }
      return out;
    },
    async remove(path) {
      // Written again later (a device sent it anew), it has another URL.
      cache.delete(path);
      const { dirs, name } = split(path);
      try {
        await (await dir(dirs, false)).removeEntry(name);
      } catch (e) {
        if (!notFound(e)) throw e;
      }
    },
  };
}

/** Files the project and its trash point to. */
export function filesInUse(project: Project): Set<string> {
  const out = new Set(project.media.map((m) => m.file));
  for (const e of project.trash) if (e.kind === 'media') out.add((e.item as { file: string }).file);
  // A system's own pack: its fonts and images, also while it waits in the trash.
  for (const s of project.systems) for (const f of systemFiles(s)) out.add(f);
  for (const e of project.trash) if (e.kind === 'system') for (const f of systemFiles(e.item as Project['systems'][number])) out.add(f);
  return out;
}

/**
 * Files under assets/ or systems/ that nothing points to and that have not been written in
 * the last day: another window may have just imported one and not saved yet.
 */
export function orphans(files: readonly StoredFile[], project: Project, now: number, graceMs = 24 * 3600_000, alsoUsed: ReadonlySet<string> = new Set()): string[] {
  const used = filesInUse(project);
  return files.filter((f) => (f.path.startsWith('assets/') || f.path.startsWith('systems/')) && !used.has(f.path) && !alsoUsed.has(f.path) && now - f.lastModified > graceMs).map((f) => f.path);
}

/** Cached thumbnails whose file is gone. */
export function staleCache(files: readonly StoredFile[], project: Project, alsoUsed: ReadonlySet<string> = new Set()): string[] {
  const used = filesInUse(project);
  return files.filter((f) => f.path.startsWith('cache/') && !used.has(cacheSource(f.path)) && !alsoUsed.has(cacheSource(f.path))).map((f) => f.path);
}

/** Where a file's thumbnail or waveform is kept: cache/<file path>.<kind>. */
export const cachePath = (file: string, kind: 'thumb' | 'peaks') => `cache/${file}.${kind}`;
const cacheSource = (path: string) => path.slice('cache/'.length).replace(/\.(thumb|peaks)$/, '');

/**
 * Copies into the store the files of the project that it lacks and that are
 * served at `base` (the example's copy, the first time it is opened, or a
 * copy saved before media lived in OPFS). Returns the paths copied.
 */
export async function copyMissing(store: MediaStore, project: Project, base: string, onProgress?: (done: number, of: number) => void): Promise<string[]> {
  const copied: string[] = [];
  const wanted: string[] = [];
  for (const path of filesInUse(project)) if (!(await store.has(path))) wanted.push(path);
  for (const [i, path] of wanted.entries()) {
    onProgress?.(i, wanted.length);
    try {
      const res = await fetch(new URL(path, base));
      // A server that answers every path with the app's page is not serving the file.
      if (!res.ok || res.headers.get('content-type')?.startsWith('text/html')) continue;
      await store.write(path, await res.blob());
      copied.push(path);
    } catch {
      // Not served there: the medium shows as missing.
    }
  }
  if (wanted.length > 0) onProgress?.(wanted.length, wanted.length);
  return copied;
}
