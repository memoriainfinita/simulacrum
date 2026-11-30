// SPDX-License-Identifier: GPL-3.0-or-later
// Edits of the project's data (boards P and Q): importing and replacing media,
// a variable's type and options, and the initial value of the system
// variables, which lives in the scene's fiction.
import type { Fiction, Media, Project, VariableDef } from '../model/schema.ts';
import { notice } from '../notice.ts';
import { isSystemVariable, type SystemVariableId } from '../vars/system.ts';
import type { EditResult } from './history.ts';
import { uniqueName } from './names.ts';
import { done, invalid, update } from './ops.ts';
import { locate } from './refs.ts';
import { Tx } from './tx.ts';
import { valueUsages } from './usages.ts';

type Value = boolean | number | string;
export type VariableRef = { kind: 'variable'; sceneId: string; id: string };

/**
 * "Importar": adds media in one history step. A name already in the library,
 * or repeated in the batch, gets "(2)".
 */
export function addMedia(project: Project, items: readonly Media[]): EditResult {
  const tx = new Tx(project);
  const names = project.media.map((m) => m.name);
  const ids = new Set(project.media.map((m) => m.id));
  const added: string[] = [];
  for (const raw of items) {
    const item = { ...raw, name: uniqueName(raw.name, names) };
    const bad = invalid('media', item);
    if (bad) return bad;
    if (ids.has(item.id)) return { status: 'refused', notice: notice('duplicateId', { kind: 'media', id: item.id }) };
    ids.add(item.id);
    names.push(item.name);
    added.push(item.name);
    tx.push(['media'], item);
  }
  return done(tx, { code: 'addMedia', params: { count: added.length, names: added.join(', ') } });
}

/** What changes when a medium's file is replaced: everything read from the new file; what it lacks is removed. */
export type MediaFile = { kind: Media['kind']; file: string } & { [K in 'durationUs' | 'width' | 'height' | 'bytes' | 'hash']?: Media[K] | undefined };

const FILE_FIELDS = ['file', 'durationUs', 'width', 'height', 'bytes', 'hash'] as const;

/**
 * "Reemplazar": the medium keeps its id, name and uses and takes the new
 * file. It must be of the same kind: an image stays an image.
 */
export function replaceMedia(project: Project, mediaId: string, next: MediaFile): EditResult {
  const at = locate(project, { kind: 'media', mediaId });
  if (!at) return { status: 'refused', notice: notice('notFound', { kind: 'media', id: mediaId }) };
  const current = at.item as unknown as Media;
  if (next.kind !== current.kind) return { status: 'refused', notice: notice('mediaKindMismatch', { mediaId, kind: next.kind, expected: current.kind }) };
  const fields: Record<string, unknown> = {};
  for (const k of FILE_FIELDS) fields[k] = next[k];
  const r = update(project, { kind: 'media', mediaId }, fields);
  if (r.status === 'ok') r.change.label = { code: 'replaceMedia', params: { id: mediaId, name: current.name } };
  return r;
}

const DEFAULT_VALUE: Record<Exclude<VariableDef['type'], 'option'>, Value> = { boolean: false, number: 0, text: '' };

function variableAt(project: Project, ref: VariableRef): { def: VariableDef; path: (string | number)[] } | EditResult {
  if (isSystemVariable(ref.id)) return { status: 'refused', notice: notice('systemVariable', { id: ref.id }) };
  const at = locate(project, ref);
  if (!at) return { status: 'refused', notice: notice('notFound', { kind: 'variable', id: ref.id }) };
  return { def: at.item as unknown as VariableDef, path: [...at.list, at.index] };
}

const isResult = (x: object): x is EditResult => 'status' in x;

/**
 * Changes a variable's type. The initial value becomes the new type's own:
 * no, 0, empty text or the first option. An option variable keeps the
 * options it had, or starts with `firstOption`. Uses written for the old type
 * stay as they are and show as warnings until they are changed.
 */
export function changeVariableType(project: Project, ref: VariableRef, type: VariableDef['type'], firstOption: string): EditResult {
  const found = variableAt(project, ref);
  if (isResult(found)) return found;
  const { def, path } = found;
  if (def.type === type) return done(new Tx(project), { code: 'variableType', params: { id: ref.id, name: def.name, type } });
  const tx = new Tx(project);
  tx.set([...path, 'type'], type);
  if (type === 'option') {
    const options = def.options && def.options.length > 0 ? def.options : [firstOption];
    if (!def.options || def.options.length === 0) tx.set([...path, 'options'], options);
    tx.set([...path, 'initial'], options[0]!);
  } else {
    if (def.options !== undefined) tx.unset([...path, 'options']);
    tx.set([...path, 'initial'], DEFAULT_VALUE[type]);
  }
  const bad = invalid('variable', tx.get(path));
  if (bad) return bad;
  return done(tx, { code: 'variableType', params: { id: ref.id, name: def.name, type } });
}

function optionVariable(project: Project, ref: VariableRef) {
  const found = variableAt(project, ref);
  if (isResult(found)) return found;
  if (found.def.type !== 'option') return { status: 'refused', notice: notice('invalidEdit', { kind: 'variable', id: ref.id, path: 'options', message: 'option' }) } satisfies EditResult;
  return { ...found, options: found.def.options ?? [] };
}

const nameTaken = (name: string): EditResult => ({ status: 'refused', notice: notice('nameTaken', { kind: 'option', name }) });

export function addOption(project: Project, ref: VariableRef, name: string): EditResult {
  const found = optionVariable(project, ref);
  if (isResult(found)) return found;
  if (found.options.includes(name)) return nameTaken(name);
  const tx = new Tx(project);
  tx.push([...found.path, 'options'], name);
  return done(tx, { code: 'addOption', params: { id: ref.id, name } });
}

/** Renames an option and every place that names it, in the same step: conditions, actions, takes and the initial value. */
export function renameOption(project: Project, ref: VariableRef, index: number, name: string): EditResult {
  const found = optionVariable(project, ref);
  if (isResult(found)) return found;
  const old = found.options[index];
  if (old === undefined) return { status: 'refused', notice: notice('notFound', { kind: 'option', id: String(index) }) };
  if (old === name) return done(new Tx(project), { code: 'renameOption', params: { id: ref.id, name } });
  if (found.options.includes(name)) return nameTaken(name);
  const tx = new Tx(project);
  tx.set([...found.path, 'options', index], name);
  for (const u of valueUsages(project, ref.sceneId, ref.id, old)) {
    if (u.field === 'variables') tx.set([...u.path, 'variables', ref.id], name);
    else tx.set([...u.path, u.field], name);
  }
  return done(tx, { code: 'renameOption', params: { id: ref.id, from: old, name } });
}

/**
 * Removes an option. The last one stays. If it was the initial value, the
 * first remaining option takes its place; other uses stay and show as
 * warnings (the interface counts them first with valueUsages).
 */
export function removeOption(project: Project, ref: VariableRef, index: number): EditResult {
  const found = optionVariable(project, ref);
  if (isResult(found)) return found;
  const old = found.options[index];
  if (old === undefined) return { status: 'refused', notice: notice('notFound', { kind: 'option', id: String(index) }) };
  if (found.options.length === 1) return { status: 'refused', notice: notice('lastOption', { id: ref.id }) };
  const tx = new Tx(project);
  tx.remove([...found.path, 'options'], index);
  if (found.def.initial === old) tx.set([...found.path, 'initial'], found.options.find((_, i) => i !== index)!);
  return done(tx, { code: 'removeOption', params: { id: ref.id, name: old } });
}

const FICTION_FIELD: Record<SystemVariableId, keyof Fiction> = { 'system:battery': 'battery', 'system:signal': 'signal', 'system:wifi': 'wifi' };

/** Initial value of battery, signal or wifi: it is the scene's fiction. */
export function setSystemInitial(project: Project, sceneId: string, id: SystemVariableId, value: number): EditResult {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) return { status: 'refused', notice: notice('notFound', { kind: 'scene', id: sceneId }) };
  const r = update(project, { kind: 'scene', sceneId }, { fiction: { ...scene.fiction, [FICTION_FIELD[id]]: value } });
  if (r.status === 'ok') r.change.label = { code: 'systemInitial', params: { id, value } };
  return r;
}
