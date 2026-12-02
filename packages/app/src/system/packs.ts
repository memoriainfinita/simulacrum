// SPDX-License-Identifier: GPL-3.0-or-later
// System packs the app carries. A project's system that carries no pack of its
// own is the built-in pack with the same folder.
import { isAppFile, loadSystemPack, packFiles, type LoadResult, type Part, type Project, type SystemPack } from '@simulacrum/core';
import movilOscuro from './movil-oscuro.json';

/** Folder name inside systems/ → built-in pack. */
const BUILTIN: Record<string, unknown> = {
  'systems/movil-oscuro': movilOscuro,
};

/** Validates a pack document (migrating an older one). */
export function readPack(doc: unknown): LoadResult<SystemPack> {
  return loadSystemPack(doc);
}

const builtinCache = new Map<string, LoadResult<SystemPack>>();

export function builtinPack(path: string): LoadResult<SystemPack> | null {
  const key = path.replace(/\/+$/, '');
  const doc = BUILTIN[key];
  if (doc === undefined) return null;
  const hit = builtinCache.get(key) ?? readPack(doc);
  builtinCache.set(key, hit);
  return hit;
}

export const BUILTIN_PATHS = Object.keys(BUILTIN);

type SystemRef = Project['systems'][number];

/**
 * The pack a system of the project stands for (its own, or the built-in one of
 * its folder), located: its fonts and images point to where they are, `app:`
 * for the files the app carries, `systems/<folder>/...` for the project's.
 * For drawing only; it is never saved.
 */
export function packOfRef(ref: SystemRef | undefined): SystemPack | null {
  if (!ref) return null;
  if (ref.pack) return locate(ref.pack, `${systemFolder(ref)}/`);
  const r = builtinPack(ref.path);
  return r?.status === 'ok' ? locate(r.value, 'app:') : null;
}

const located = new WeakMap<SystemPack, Map<string, SystemPack>>();

/** The same object for the same pack and place, so effects keyed on it do not run again. */
function locate(pack: SystemPack, prefix: string): SystemPack {
  const byPrefix = located.get(pack) ?? new Map<string, SystemPack>();
  located.set(pack, byPrefix);
  const hit = byPrefix.get(prefix);
  if (hit) return hit;
  // A copy of a built-in pack keeps using the app's fonts: those stay where they are.
  const at = (file: string) => (isAppFile(file) ? file : `${prefix}${file}`);
  const part = (p: Part): Part => ({
    ...p,
    ...(typeof p.image === 'string' ? { image: at(p.image) } : {}),
    ...(p.children ? { children: p.children.map(part) } : {}),
  });
  const out: SystemPack = {
    ...pack,
    fonts: pack.fonts.map((f) => ({ ...f, file: at(f.file) })),
    components: pack.components.map((c) => ({ ...c, root: part(c.root) })),
  };
  byPrefix.set(prefix, out);
  return out;
}

export function packOf(project: Pick<Project, 'systems'>, systemId: string): SystemPack | null {
  return packOfRef(project.systems.find((s) => s.id === systemId));
}

/** Folder of a system, without a trailing slash: `systems/<folder>`. */
export const systemFolder = (ref: Pick<SystemRef, 'path'>) => ref.path.replace(/\/+$/, '');

/** Files of a system's own pack, from the project's root (`systems/<folder>/fonts/...`). */
export function systemFiles(ref: SystemRef): string[] {
  return ref.pack ? packFiles(ref.pack).map((f) => `${systemFolder(ref)}/${f}`) : [];
}
