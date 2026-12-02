// SPDX-License-Identifier: GPL-3.0-or-later
// System packs the app carries. A project's system that carries no pack of its
// own is the built-in pack with the same folder.
import { loadSystemPack, packFiles, type LoadResult, type Project, type SystemPack } from '@simulacrum/core';
import movilOscuro from './movil-oscuro.json';

/** Folder name inside systems/ → built-in pack. */
const BUILTIN: Record<string, unknown> = {
  'systems/movil-oscuro': movilOscuro,
};

/** Validates a pack document (migrating an older one). */
export function readPack(doc: unknown): LoadResult<SystemPack> {
  return loadSystemPack(doc);
}

export function builtinPack(path: string): LoadResult<SystemPack> | null {
  const doc = BUILTIN[path.replace(/\/+$/, '')];
  return doc === undefined ? null : readPack(doc);
}

export const BUILTIN_PATHS = Object.keys(BUILTIN);

type SystemRef = Project['systems'][number];

/** The pack a system of the project stands for: its own, or the built-in one of its folder. */
export function packOfRef(ref: SystemRef | undefined): SystemPack | null {
  if (!ref) return null;
  if (ref.pack) return ref.pack;
  const r = builtinPack(ref.path);
  return r?.status === 'ok' ? r.value : null;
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
