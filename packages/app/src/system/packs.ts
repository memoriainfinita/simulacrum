// SPDX-License-Identifier: GPL-3.0-or-later
// System packs the app carries. A project's system whose folder has no
// pack.json of its own falls back to the built-in pack with the same folder.
import { loadSystemPack, type LoadResult, type SystemPack } from '@simulacrum/core';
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
