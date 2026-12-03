// SPDX-License-Identifier: GPL-3.0-or-later
// Edits of a pack the project carries (board I): one token, or the pack's
// own data. Each one changes only that value, so a colour dragged through
// the picker is a few small steps that a gesture joins into one. The
// built-in packs are not edited: they are the app's, and a copy of the
// project's own is made first.
import * as v from 'valibot';
import { SystemPackSchema, isSafeCss, type SystemPack } from '../model/system.ts';
import type { Project } from '../model/schema.ts';
import type { DeviceTypeSchema, Transition } from '../model/primitives.ts';

type DeviceType = v.InferOutput<typeof DeviceTypeSchema>;
import { notice } from '../notice.ts';
import type { EditResult } from './history.ts';
import { done } from './ops.ts';
import { Tx } from './tx.ts';

/** Token tables a role of which is a plain string. */
export type TokenGroup = 'color' | 'otherColor' | 'typography' | 'shape';

/** The pack's own data that is not a token. */
export interface PackFields {
  name?: string;
  author?: string;
  license?: string;
  deviceTypes?: DeviceType[];
  transition?: Transition;
  /** Theme of `color`. */
  theme?: 'light' | 'dark';
  /** Modo libre: elements may set colours and typography of their own. */
  free?: boolean;
}

type Located = { index: number; pack: SystemPack; name: string } | EditResult;

function ownPack(project: Project, systemId: string): Located {
  const index = project.systems.findIndex((s) => s.id === systemId);
  if (index < 0) return { status: 'refused', notice: notice('notFound', { kind: 'system', id: systemId }) };
  const ref = project.systems[index]!;
  if (!ref.pack) return { status: 'refused', notice: notice('packNotEditable', { systemId }) };
  return { index, pack: ref.pack, name: ref.name };
}

function checked(pack: SystemPack, systemId: string): EditResult | null {
  const r = v.safeParse(SystemPackSchema, pack);
  if (r.success) return null;
  const issue = r.issues[0]!;
  return { status: 'refused', notice: notice('invalidEdit', { kind: 'system', id: systemId, path: v.getDotPath(issue) ?? '', message: issue.message }) };
}

/**
 * Sets a role of a token table to a value; `undefined` takes out a role the
 * pack added (the six colour roles every pack has cannot go). A value that
 * could not go into CSS as it is is refused.
 */
export function setPackToken(project: Project, systemId: string, group: TokenGroup, role: string, value: string | undefined): EditResult {
  const at = ownPack(project, systemId);
  if ('status' in at) return at;
  if (value !== undefined && !isSafeCss(value)) return { status: 'refused', notice: notice('unsafeValue', { group, role }) };
  const table = at.pack.tokens[group] as Record<string, string> | undefined;
  if (!table) return { status: 'refused', notice: notice('notFound', { kind: 'token', id: `${group}.${role}` }) };
  if (table[role] === value) return { status: 'refused', notice: notice('invalidEdit', { kind: 'system', id: systemId, path: `tokens.${group}.${role}`, message: 'unchanged' }) };
  const next = { ...table };
  if (value === undefined) delete next[role];
  else next[role] = value;
  const bad = checked({ ...at.pack, tokens: { ...at.pack.tokens, [group]: next } }, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set(['systems', at.index, 'pack', 'tokens', group, role], value);
  return done(tx, { code: 'packToken', params: { kind: 'system', id: systemId, name: at.name, group, role } });
}

/** Changes the pack's name, author, licence, device types, transition or theme. The name is the system's too. */
export function setPackFields(project: Project, systemId: string, fields: PackFields): EditResult {
  const at = ownPack(project, systemId);
  if ('status' in at) return at;
  const { transition, theme, ...own } = fields;
  const pack: SystemPack = {
    ...at.pack,
    ...own,
    tokens: { ...at.pack.tokens, ...(transition ? { motion: { transition } } : {}), ...(theme ? { theme } : {}) },
  };
  const bad = checked(pack, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  for (const [k, x] of Object.entries(own)) tx.set(['systems', at.index, 'pack', k], x);
  if (fields.name !== undefined) tx.set(['systems', at.index, 'name'], fields.name);
  if (transition) tx.set(['systems', at.index, 'pack', 'tokens', 'motion', 'transition'], transition);
  if (theme) tx.set(['systems', at.index, 'pack', 'tokens', 'theme'], theme);
  return done(tx, { code: 'packData', params: { kind: 'system', id: systemId, name: fields.name ?? at.name } });
}

/**
 * Gives the pack colours for the other theme (starting from its own, to be
 * changed role by role), or takes them away: "cambiar tema" then leaves the
 * device as it is.
 */
export function setOtherTheme(project: Project, systemId: string, on: boolean): EditResult {
  const at = ownPack(project, systemId);
  if ('status' in at) return at;
  if (on === (at.pack.tokens.otherColor !== undefined)) return { status: 'refused', notice: notice('invalidEdit', { kind: 'system', id: systemId, path: 'tokens.otherColor', message: 'unchanged' }) };
  const tx = new Tx(project);
  tx.set(['systems', at.index, 'pack', 'tokens', 'otherColor'], on ? { ...at.pack.tokens.color } : undefined);
  return done(tx, { code: 'packData', params: { kind: 'system', id: systemId, name: at.name } });
}

/**
 * "Reemplazar el existente" on import (board AG): the system keeps its id,
 * name and devices, and takes the imported pack, whose files are in a new
 * folder (a path is never written over: devices and caches know a file by
 * its path). Undo goes back to the old pack and folder, still there.
 */
export function replacePack(project: Project, systemId: string, pack: SystemPack, path: string): EditResult {
  const at = ownPack(project, systemId);
  if ('status' in at) return at;
  const bad = checked(pack, systemId);
  if (bad) return bad;
  if (project.systems.some((s) => s.path.replace(/\/+$/, '') === path.replace(/\/+$/, ''))) return { status: 'refused', notice: notice('invalidEdit', { kind: 'system', id: systemId, path: 'path', message: 'folder in use' }) };
  const tx = new Tx(project);
  tx.set(['systems', at.index, 'pack'], { ...pack, name: at.name });
  tx.set(['systems', at.index, 'path'], path);
  return done(tx, { code: 'replacePack', params: { kind: 'system', id: systemId, name: at.name } });
}
