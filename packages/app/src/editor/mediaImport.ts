// SPDX-License-Identifier: GPL-3.0-or-later
// "Importar" and "Reemplazar" (board P). A file is accepted when this browser
// decodes it, which is checked by decoding it: an image, a video's first
// frame, a whole sound, a font. Nothing is converted. Each file is hashed so
// the same one is not imported twice, the free space is checked before
// writing, and the files go to OPFS under a path of their own.
import { addMedia, replaceMedia, type Media } from '@simulacrum/core';
import { cachePath, type MediaStore } from '../ports/mediaFiles.ts';
import { hashBlob } from '../ports/sha256.ts';
import type { EditorStore } from './store.ts';

export type MediaKind = Media['kind'];

/** What the library accepts, by extension (design of 2026-11-30). */
export const EXTENSIONS: Record<string, MediaKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', avif: 'image', svg: 'image',
  webm: 'video', mp4: 'video', m4v: 'video',
  ogg: 'sound', oga: 'sound', opus: 'sound', mp3: 'sound', wav: 'sound', m4a: 'sound', aac: 'sound', flac: 'sound',
  woff2: 'font', woff: 'font', ttf: 'font', otf: 'font',
};

/** For the file picker. */
export const ACCEPT = Object.keys(EXTENSIONS).map((e) => `.${e}`).join(',');

export const extensionOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
export const baseName = (name: string): string => name.replace(/\.[a-z0-9]+$/i, '') || name;

export function kindOf(file: { name: string; type: string }): MediaKind | null {
  const byExt = EXTENSIONS[extensionOf(file.name)];
  if (byExt) {
    // A WebM or Ogg that says it is only sound is a sound.
    if (byExt === 'video' && file.type.startsWith('audio/')) return 'sound';
    return byExt;
  }
  return null;
}

/** What decoding a file tells. */
export interface Probe {
  kind: MediaKind;
  width?: number;
  height?: number;
  durationUs?: number;
  /** Video: a frame to show in the library. */
  thumb?: Blob;
  /** Sound: the waveform, 0 to 1. */
  peaks?: number[];
}

export type ProbeFn = (file: File, kind: MediaKind) => Promise<Probe>;

export type Rejection = { name: string; reason: 'format' | 'decode' | 'space' | 'kind' | 'write'; missingBytes?: number };

export interface ImportReport {
  /** Ids of the media added. */
  added: string[];
  rejected: Rejection[];
  /** Already in the library: not imported again. */
  duplicates: { name: string; mediaId: string }[];
  /** Imported without a duration the engine can schedule its end with. */
  noDuration: string[];
}

export interface ImportDeps {
  store: EditorStore;
  files: MediaStore;
  probe: ProbeFn;
  hash?: (file: Blob) => Promise<string>;
  /** Free bytes, or null when the browser does not say. */
  freeBytes(): Promise<number | null>;
  /** Asked once, at the first import: keeps the files when the browser is short of space. */
  persist(): Promise<void>;
}

const timed = (kind: MediaKind) => kind === 'sound' || kind === 'video';

const pathFor = (mediaId: string, n: number, file: { name: string }) => `assets/${mediaId}-${n}.${extensionOf(file.name)}`;

async function writeCache(files: MediaStore, path: string, probe: Probe): Promise<void> {
  // Thumbnails can be made again: a failure here does not stop the import.
  try {
    if (probe.thumb) await files.write(cachePath(path, 'thumb'), probe.thumb);
    if (probe.peaks) await files.write(cachePath(path, 'peaks'), new Blob([JSON.stringify(probe.peaks)], { type: 'application/json' }));
  } catch {
    // Left without a thumbnail.
  }
}

/** Imports files in one history step; what cannot be imported is reported, the rest goes in. */
export async function importFiles(deps: ImportDeps, list: readonly File[]): Promise<ImportReport> {
  const report: ImportReport = { added: [], rejected: [], duplicates: [], noDuration: [] };
  const known = new Map(deps.store.project.peek().media.filter((m) => m.hash).map((m) => [m.hash!, m.id]));
  const ready: { file: File; probe: Probe; hash: string; id: string }[] = [];
  const hash = deps.hash ?? hashBlob;

  for (const file of list) {
    const kind = kindOf(file);
    if (!kind) {
      report.rejected.push({ name: file.name, reason: 'format' });
      continue;
    }
    let probe: Probe;
    try {
      probe = await deps.probe(file, kind);
    } catch {
      report.rejected.push({ name: file.name, reason: 'decode' });
      continue;
    }
    const h = await hash(file);
    const existing = known.get(h);
    if (existing) {
      report.duplicates.push({ name: file.name, mediaId: existing });
      continue;
    }
    const id = deps.store.ids.next();
    known.set(h, id);
    ready.push({ file, probe, hash: h, id });
  }
  if (ready.length === 0) return report;

  // Not awaited: Firefox asks the user, and the import does not wait for the answer.
  void deps.persist().catch(() => {});
  let free = await deps.freeBytes().catch(() => null);
  const items: Media[] = [];
  for (const r of ready) {
    if (free !== null && r.file.size > free) {
      report.rejected.push({ name: r.file.name, reason: 'space', missingBytes: r.file.size - free });
      continue;
    }
    const path = pathFor(r.id, 1, r.file);
    try {
      await deps.files.write(path, r.file);
    } catch {
      report.rejected.push({ name: r.file.name, reason: 'write' });
      continue;
    }
    if (free !== null) free -= r.file.size;
    await writeCache(deps.files, path, r.probe);
    const item: Media = { id: r.id, name: baseName(r.file.name), kind: r.probe.kind, file: path, bytes: r.file.size, hash: r.hash };
    if (r.probe.width !== undefined) item.width = r.probe.width;
    if (r.probe.height !== undefined) item.height = r.probe.height;
    if (r.probe.durationUs !== undefined) item.durationUs = r.probe.durationUs;
    else if (timed(r.probe.kind)) report.noDuration.push(item.name);
    items.push(item);
  }
  // Files written for nothing (a refused step) are swept on a later open.
  if (items.length > 0 && deps.store.apply(addMedia(deps.store.project.peek(), items))) report.added = items.map((m) => m.id);
  return report;
}

/** The next free file number for a medium: assets/<id>-<n>.<ext>. */
async function nextNumber(files: MediaStore, mediaId: string): Promise<number> {
  const taken = (await files.list('assets')).map((f) => new RegExp(`^assets/${mediaId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)\\.`).exec(f.path)?.[1]).filter((n) => n !== undefined).map(Number);
  return Math.max(0, ...taken) + 1;
}

export type ReplaceResult = { status: 'ok'; noDuration: boolean } | { status: 'rejected'; rejection: Rejection };

/** Gives a medium a new file of the same kind; the old file stays for undo. */
export async function replaceFile(deps: ImportDeps, mediaId: string, file: File): Promise<ReplaceResult> {
  const current = deps.store.project.peek().media.find((m) => m.id === mediaId);
  const reject = (reason: Rejection['reason'], missingBytes?: number): ReplaceResult => ({ status: 'rejected', rejection: { name: file.name, reason, ...(missingBytes !== undefined ? { missingBytes } : {}) } });
  if (!current) return reject('write');
  const kind = kindOf(file);
  if (!kind) return reject('format');
  if (kind !== current.kind) return reject('kind');
  let probe: Probe;
  try {
    probe = await deps.probe(file, kind);
  } catch {
    return reject('decode');
  }
  const h = await (deps.hash ?? hashBlob)(file);
  void deps.persist().catch(() => {});
  const free = await deps.freeBytes().catch(() => null);
  if (free !== null && file.size > free) return reject('space', file.size - free);
  const path = pathFor(mediaId, await nextNumber(deps.files, mediaId), file);
  try {
    await deps.files.write(path, file);
  } catch {
    return reject('write');
  }
  await writeCache(deps.files, path, probe);
  const ok = deps.store.apply(
    replaceMedia(deps.store.project.peek(), mediaId, { kind, file: path, durationUs: probe.durationUs, width: probe.width, height: probe.height, bytes: file.size, hash: h }),
  );
  if (!ok) return reject('write');
  return { status: 'ok', noDuration: timed(kind) && probe.durationUs === undefined };
}
