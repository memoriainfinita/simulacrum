// SPDX-License-Identifier: GPL-3.0-or-later
// The rules of the project list, apart from the browser's storage so they can
// be tested: what a row of the list holds, copies, backups and which files of
// an archive are taken in.
import { uniqueName, type Project } from '@simulacrum/core';
import { systemFiles, systemFolder } from '../system/packs.ts';

/** A row of the list of projects (Inicio): enough to draw its card without opening it. */
export interface ProjectMeta {
  id: string;
  name: string;
  scenes: number;
  devices: number;
  /** Things in its trash. */
  trash: number;
  formatVersion: number;
  /** Last change saved, ms since the epoch. */
  modified: number;
  /** Last time it was opened. */
  opened: number;
  /** A copy of a built-in example: its media can be fetched again from the app. */
  example: boolean;
}

const count = (x: unknown) => (Array.isArray(x) ? x.length : 0);

/** The row of a stored project, read defensively: the project may be of another format. */
export function metaFromJson(id: string, json: unknown, now: number): ProjectMeta {
  const o = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  return {
    id,
    name: typeof o.name === 'string' ? o.name : id,
    scenes: count(o.scenes),
    devices: count(o.devices),
    trash: count(o.trash),
    formatVersion: typeof o.formatVersion === 'number' ? o.formatVersion : 0,
    modified: now,
    opened: now,
    example: false,
  };
}

/** Most recently opened first. */
export const recentFirst = (rows: readonly ProjectMeta[]): ProjectMeta[] => [...rows].sort((a, b) => b.opened - a.opened || a.name.localeCompare(b.name));

export const newProjectId = (): string => `p-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

/**
 * A copy of a project under a new id. Only the id changes: the ids inside a
 * project are its own, and everything kept in the browser (files, logs, the
 * tabs' channel) hangs off the project's id. The name gets "(2)" if it is
 * taken; the trash stays behind.
 */
export function asCopy(project: Project, id: string, takenNames: Iterable<string>): Project {
  return { ...project, id, name: uniqueName(project.name, takenNames), trash: [] };
}

/** Files of the project's media, without the trash's: what a copy or an export carries. */
export const mediaFiles = (project: Project): string[] => [...new Set(project.media.map((m) => m.file))];

/** Files of the project's own system packs (their fonts and images under systems/), without the trash's. */
export const packFiles = (project: Pick<Project, 'systems'>): string[] => [...new Set(project.systems.flatMap(systemFiles))];

/** Everything a copy or an export carries besides project.json and the logs. */
export const projectFiles = (project: Project): string[] => [...new Set([...mediaFiles(project), ...packFiles(project)])];

/** Where a system's own pack goes in the archive. */
export const packJsonPath = (ref: Pick<Project['systems'][number], 'path'>) => `${systemFolder(ref)}/pack.json`;

/** Take ids still in a scene: their logs go with an export; those of takes in the trash do not. */
export function liveTakeIds(project: Project): Set<string> {
  return new Set(project.scenes.flatMap((s) => s.takes.map((t) => t.id)));
}

/** A log file name (`<take>.<run>.<device>.jsonl`) that belongs to one of these takes. */
export function logOfTakes(name: string, takes: ReadonlySet<string>): boolean {
  for (const id of takes) if (name.startsWith(`${id}.`) && /^\d+\.[^/]+\.jsonl$/.test(name.slice(id.length + 1))) return true;
  return false;
}

export const BACKUPS_KEPT = 5;

export interface BackupRow {
  key: string;
  at: number;
  /** The project as it was, serialized, to compare. */
  json: string;
}

/** Key of a backup: the project's id, then the time, so a key range lists them in order. */
export const backupKey = (projectId: string, at: number): string => `${projectId}\u0000${String(at).padStart(15, '0')}`;
export const backupRange = (projectId: string): [string, string] => [`${projectId}\u0000`, `${projectId}\u0000￿`];

/**
 * On opening a project, a copy of how it was is kept, unless it is the same
 * as the newest one kept: opening an unchanged project five times must not
 * push out the backups that matter. Only the last `keep` stay.
 */
export function backupPlan(existing: readonly BackupRow[], current: string, keep = BACKUPS_KEPT): { add: boolean; remove: string[] } {
  const sorted = [...existing].sort((a, b) => a.at - b.at);
  const add = sorted.at(-1)?.json !== current;
  const total = sorted.length + (add ? 1 : 0);
  return { add, remove: total > keep ? sorted.slice(0, total - keep).map((b) => b.key) : [] };
}

/** What an imported archive may hold; anything else is left out. */
export function archivePath(path: string): 'project' | 'asset' | 'log' | 'system' | null {
  if (path === 'project.json') return 'project';
  if (path.startsWith('assets/') && path.length > 7) return 'asset';
  if (/^logs\/[^/]+\.jsonl$/.test(path)) return 'log';
  if (path.startsWith('systems/') && path.length > 8) return 'system';
  return null;
}

/** Media whose file the archive does not carry. */
export function missingMedia(project: Project, carried: ReadonlySet<string>): string[] {
  return project.media.filter((m) => !carried.has(m.file)).map((m) => m.name);
}

/** A file name for the export: the project's name without what file systems refuse. */
export function exportName(name: string, fallback: string): string {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  return `${clean || fallback}.simulacrum`;
}
