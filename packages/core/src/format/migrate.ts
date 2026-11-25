// SPDX-License-Identifier: GPL-3.0-or-later
// Chained migrations from version n to n+1. A migration that changes how the
// engine behaves must also rewrite recorded input logs so old takes replay the same.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Migration {
  from: number;
  to: number;
  /** Rewrites project.json from `from` to `to`. Must not mutate its input. */
  project: (doc: Record<string, Json>) => Record<string, Json>;
  /** Rewrites one input-log line (header or entry). Identity when logs are unaffected. */
  logLine?: (line: Record<string, Json>, kind: 'header' | 'entry') => Record<string, Json>;
}

export interface MigrationChain {
  current: number;
  migrations: readonly Migration[];
}

export type VersionCheck =
  | { status: 'current' }
  | { status: 'older'; from: number }
  | { status: 'newer'; version: number }
  | { status: 'invalid'; reason: 'missingVersion' | 'gap'; version?: number };

export function checkChain(chain: MigrationChain): void {
  for (let v = 1; v < chain.current; v++) {
    const steps = chain.migrations.filter((m) => m.from === v);
    if (steps.length !== 1 || steps[0]?.to !== v + 1) {
      throw new Error(`migration chain broken at version ${v}`);
    }
  }
}

export function versionOf(doc: unknown, chain: MigrationChain): VersionCheck {
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return { status: 'invalid', reason: 'missingVersion' };
  const version = (doc as Record<string, unknown>)['formatVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { status: 'invalid', reason: 'missingVersion' };
  }
  if (version > chain.current) return { status: 'newer', version };
  if (version < chain.current) return { status: 'older', from: version };
  return { status: 'current' };
}

function step(chain: MigrationChain, version: number): Migration {
  const m = chain.migrations.find((x) => x.from === version);
  if (!m) throw new Error(`no migration from version ${version}`);
  return m;
}

export function migrateProject(doc: Record<string, Json>, chain: MigrationChain): Record<string, Json> {
  let out = doc;
  let version = out['formatVersion'] as number;
  while (version < chain.current) {
    const m = step(chain, version);
    out = { ...m.project(out), formatVersion: m.to };
    version = m.to;
  }
  return out;
}

export function migrateLogLine(
  line: Record<string, Json>,
  kind: 'header' | 'entry',
  fromVersion: number,
  chain: MigrationChain,
): Record<string, Json> {
  let out = line;
  for (let version = fromVersion; version < chain.current; version++) {
    const m = step(chain, version);
    if (m.logLine) out = m.logLine(out, kind);
  }
  if (kind === 'header') out = { ...out, formatVersion: chain.current };
  return out;
}
