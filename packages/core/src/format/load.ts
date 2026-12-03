// SPDX-License-Identifier: GPL-3.0-or-later
import * as v from 'valibot';
import { ProjectSchema, type Project } from '../model/schema.ts';
import { SystemPackSchema, withComponentIds, type SystemPack } from '../model/system.ts';
import { notice, type Notice } from '../notice.ts';
import { checkIntegrity, type IntegrityOptions } from './integrity.ts';
import { checkChain, migrateProject, versionOf, type Json, type MigrationChain } from './migrate.ts';
import { projectChain, systemChain } from './versions.ts';

export interface SchemaIssue {
  path: string;
  message: string;
}

export type LoadResult<T> =
  | { status: 'ok'; value: T; migratedFrom?: number; notices: Notice[] }
  | { status: 'newer'; version: number }
  | { status: 'invalid'; issues: SchemaIssue[] };

function load<T>(
  doc: unknown,
  chain: MigrationChain,
  schema: v.GenericSchema<unknown, T>,
  extra: (value: T) => Notice[],
): LoadResult<T> {
  checkChain(chain);
  const version = versionOf(doc, chain);
  if (version.status === 'newer') return { status: 'newer', version: version.version };
  if (version.status === 'invalid') {
    return { status: 'invalid', issues: [{ path: 'formatVersion', message: version.reason }] };
  }
  const migrated = version.status === 'older' ? migrateProject(doc as Record<string, Json>, chain) : doc;
  const parsed = v.safeParse(schema, migrated);
  if (!parsed.success) {
    return {
      status: 'invalid',
      issues: parsed.issues.map((i) => ({ path: v.getDotPath(i) ?? '', message: i.message })),
    };
  }
  const result: LoadResult<T> = { status: 'ok', value: parsed.output, notices: extra(parsed.output) };
  if (version.status === 'older') result.migratedFrom = version.from;
  return result;
}

function mediaNotices(project: Project): Notice[] {
  return project.media
    .filter((m) => (m.kind === 'sound' || m.kind === 'video') && m.durationUs === undefined)
    .map((m) => notice('mediaWithoutDuration', { mediaId: m.id }));
}

/** Opens project.json: migrates an older one, refuses a newer one, validates and checks references. */
export function loadProject(doc: unknown, chain: MigrationChain = projectChain, options: IntegrityOptions = {}): LoadResult<Project> {
  return load(packsWithIds(doc), chain, ProjectSchema, (p) => [...checkIntegrity(p, options), ...mediaNotices(p)]);
}

/** The packs a project carries, with an id on every component (see `withComponentIds`). */
function packsWithIds(doc: unknown): unknown {
  const systems = typeof doc === 'object' && doc !== null ? (doc as { systems?: unknown }).systems : undefined;
  if (!Array.isArray(systems)) return doc;
  const next = systems.map((s) => (typeof s === 'object' && s !== null && 'pack' in s ? { ...s, pack: withComponentIds((s as { pack: unknown }).pack) } : s));
  return next.every((s, i) => s === systems[i] || (s as { pack: unknown }).pack === (systems[i] as { pack: unknown }).pack) ? doc : { ...(doc as object), systems: next };
}

export function loadSystemPack(doc: unknown, chain: MigrationChain = systemChain): LoadResult<SystemPack> {
  return load(withComponentIds(doc), chain, SystemPackSchema, (pack) =>
    pack.fonts
      .filter((f) => f.license === undefined)
      .map((f) => notice('fontWithoutLicense', { family: f.family })),
  );
}
