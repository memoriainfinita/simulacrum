// SPDX-License-Identifier: GPL-3.0-or-later
// Edits by reference: create, change fields, reorder, remove and duplicate.
// Scenes, screens, devices, media and packs are not removed here: they go to
// the trash (trash.ts). Every edit checks the item it leaves against its
// schema, so the project keeps the shape the rest of the core expects;
// references between items are checked by checkIntegrity, as warnings.
import * as v from 'valibot';
import {
  CommandDefSchema,
  DeviceSchema,
  ElementSchema,
  MediaSchema,
  MessageDefSchema,
  ParticipantSchema,
  RuleSchema,
  SceneSchema,
  ScreenSchema,
  SystemRefSchema,
  TakeSchema,
  VariableDefSchema,
  type Device,
  type Fiction,
  type Participant,
  type Project,
  type Scene,
  type Screen,
} from '../model/schema.ts';
import { notice } from '../notice.ts';
import type { IdSource } from '../ports.ts';
import type { EditLabel, EditResult } from './history.ts';
import { uniqueName } from './names.ts';
import { keyOf, LIST_OF, locate, pathOf, type ItemKind, type ItemRef, type Parent, type Ref } from './refs.ts';
import { cloneJson, Tx } from './tx.ts';

export const ITEM_SCHEMA: Record<ItemKind, v.GenericSchema> = {
  scene: SceneSchema,
  device: DeviceSchema,
  media: MediaSchema,
  system: SystemRefSchema,
  participant: ParticipantSchema,
  screen: ScreenSchema,
  element: ElementSchema,
  rule: RuleSchema,
  variable: VariableDefSchema,
  message: MessageDefSchema,
  command: CommandDefSchema,
  take: TakeSchema,
};

/** Deleted to the trash, never removed outright. */
export const TRASHED_KINDS: readonly ItemKind[] = ['scene', 'screen', 'device', 'media', 'system', 'take'];

/** Lists whose items have their own Ref: not replaced whole through update(). */
const CHILD_LISTS = new Set(['scenes', 'devices', 'media', 'systems', 'participants', 'screens', 'elements', 'rules', 'variables', 'messages', 'commands', 'takes', 'trash']);

/** Names that must not repeat among siblings; a copy gets "(2)". */
const NAMED_UNIQUE: readonly ItemKind[] = ['scene', 'device', 'media', 'system', 'screen', 'take', 'variable', 'message', 'command'];

/** Data of a scene whose names are refused when taken: the flow and the operator name them. */
const STRICT_NAMES: readonly ItemKind[] = ['variable', 'message', 'command'];

/**
 * Rules a variable, message or command must keep among its siblings: a name
 * of its own, and a message between two different devices. `siblings` are the
 * other items of the list, without the one being edited.
 */
function checkData(kind: ItemKind, item: Record<string, unknown>, siblings: readonly Record<string, unknown>[], checkName = true): EditResult | null {
  if (!STRICT_NAMES.includes(kind)) return null;
  const name = String(item['name']);
  if (checkName && siblings.some((x) => x['name'] === name)) return { status: 'refused', notice: notice('nameTaken', { kind, name }) };
  if (kind === 'message' && item['from'] === item['to']) return { status: 'refused', notice: notice('messageToSelf', { id: String(item['id']), deviceId: String(item['from']) }) };
  return null;
}

const notFound = (ref: Ref): EditResult => ({ status: 'refused', notice: notice('notFound', { kind: ref.kind, id: refId(ref) }) });

function refId(ref: Ref): string {
  const l = ref as Record<string, unknown>;
  return String(l['id'] ?? l['ruleId'] ?? l['elementId'] ?? l['screenId'] ?? l['mediaId'] ?? l['systemId'] ?? l['deviceId'] ?? l['sceneId']);
}

export function invalid(kind: ItemKind, item: unknown): EditResult | null {
  const r = v.safeParse(ITEM_SCHEMA[kind], item);
  if (r.success) return null;
  const issue = r.issues[0]!;
  const id = (item as { id?: string; deviceId?: string })?.[keyOf(kind)] ?? '';
  return { status: 'refused', notice: notice('invalidEdit', { kind, id, path: v.getDotPath(issue) ?? '', message: issue.message }) };
}

const label = (code: string, params: Record<string, string | number | undefined>): EditLabel => {
  const clean: Record<string, string | number> = {};
  for (const [k, x] of Object.entries(params)) if (x !== undefined) clean[k] = x;
  return { code, params: clean };
};

export function done(tx: Tx<Project>, l: EditLabel): EditResult {
  return { status: 'ok', change: { project: tx.value, patches: tx.patches, inverse: tx.inverse, label: l } };
}

const nameOf = (item: unknown): string | undefined => (item as { name?: string }).name;

/** Adds an item to a list: at the end, or at `index`. The id comes from the caller (IdSource). */
export function create(project: Project, parent: Parent, kind: ItemKind, item: Record<string, unknown>, index?: number): EditResult {
  const base = pathOf(project, parent);
  if (!base) return { status: 'refused', notice: notice('notFound', { kind: parent.kind, id: 'sceneId' in parent ? parent.sceneId : 'project' }) };
  const bad = invalid(kind, item);
  if (bad) return bad;
  const list = [...base, LIST_OF[kind]];
  const tx = new Tx(project);
  const existing = tx.get<Record<string, unknown>[] | undefined>(list);
  if (!existing) return { status: 'refused', notice: notice('notFound', { kind: parent.kind, id: LIST_OF[kind] }) };
  const key = keyOf(kind);
  if (existing.some((x) => x[key] === item[key])) return { status: 'refused', notice: notice('duplicateId', { kind, id: String(item[key]) }) };
  const clash = checkData(kind, item, existing);
  if (clash) return clash;
  tx.insert(list, index ?? existing.length, item);
  return done(tx, label('create', { kind, id: String(item[key]), name: nameOf(item) }));
}

/** Changes top-level fields of an item; `undefined` removes an optional field. */
export function update(project: Project, ref: Ref, fields: Record<string, unknown>): EditResult {
  if (ref.kind === 'project') return updateProject(project, fields);
  const at = locate(project, ref);
  if (!at) return notFound(ref);
  for (const key of Object.keys(fields)) {
    // Child lists are edited item by item, so deletes go through the trash and the start screen stays guarded.
    if (key === 'id' || key === 'type' || CHILD_LISTS.has(key) || (ref.kind === 'participant' && key === 'deviceId')) {
      return { status: 'refused', notice: notice('fieldNotEditable', { kind: ref.kind, field: key }) };
    }
  }
  const after = { ...at.item, ...fields };
  for (const [k, x] of Object.entries(fields)) if (x === undefined) delete after[k];
  const bad = invalid(ref.kind, after);
  if (bad) return bad;
  const tx = new Tx(project);
  const clash = checkData(ref.kind, after, tx.get<Record<string, unknown>[]>(at.list).filter((_, i) => i !== at.index), 'name' in fields);
  if (clash) return clash;
  const path = [...at.list, at.index];
  for (const [k, x] of Object.entries(fields)) {
    if (x === undefined) {
      if (Object.hasOwn(at.item, k)) tx.unset([...path, k]);
    } else if (JSON.stringify(at.item[k]) !== JSON.stringify(x)) tx.set([...path, k], x);
  }
  return done(tx, label('update', { kind: ref.kind, id: refId(ref), name: nameOf(after), fields: Object.keys(fields).join(',') }));
}

/** The project's own fields: only its name; the rest is the format version, its id and the lists. */
function updateProject(project: Project, fields: Record<string, unknown>): EditResult {
  for (const [key, x] of Object.entries(fields)) {
    if (key !== 'name') return { status: 'refused', notice: notice('fieldNotEditable', { kind: 'project', field: key }) };
    if (typeof x !== 'string') return { status: 'refused', notice: notice('invalidEdit', { kind: 'project', id: project.id, path: 'name', message: 'string' }) };
  }
  const tx = new Tx(project);
  if (fields['name'] !== project.name) tx.set(['name'], fields['name']);
  return done(tx, label('update', { kind: 'project', id: project.id, name: fields['name'] as string, fields: 'name' }));
}

/** Moves an item within its list (order of rules, screens, scenes...). */
export function move(project: Project, ref: ItemRef, toIndex: number): EditResult {
  const at = locate(project, ref);
  if (!at) return notFound(ref);
  const tx = new Tx(project);
  const length = tx.get<unknown[]>(at.list).length;
  const to = Math.max(0, Math.min(length - 1, toIndex));
  tx.move(at.list, at.index, to);
  return done(tx, label('move', { kind: ref.kind, id: refId(ref), name: nameOf(at.item) }));
}

/** Removes an item that does not go to the trash (element, rule, variable, take...). */
export function remove(project: Project, ref: ItemRef): EditResult {
  if (TRASHED_KINDS.includes(ref.kind)) return { status: 'refused', notice: notice('useTrash', { kind: ref.kind }) };
  const at = locate(project, ref);
  if (!at) return notFound(ref);
  const tx = new Tx(project);
  tx.remove(at.list, at.index);
  return done(tx, label('remove', { kind: ref.kind, id: refId(ref), name: nameOf(at.item) }));
}

/**
 * New ids for a copied screen, element or rule, and for everything inside it
 * that has an id. References inside the copy to copied things point to the
 * copies (a "play video" of an element on the same screen).
 */
export function renewIds<T>(item: T, ids: IdSource): T {
  const copy = cloneJson(item);
  const map = new Map<string, string>();
  const assign = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(assign);
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      if (typeof o['id'] === 'string') {
        const fresh = ids.next();
        map.set(o['id'], fresh);
        o['id'] = fresh;
      }
      Object.values(o).forEach(assign);
    }
  };
  const rewrite = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(rewrite);
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      for (const key of ['elementId', 'screenId']) {
        const x = o[key];
        if (typeof x === 'string' && map.has(x)) o[key] = map.get(x);
      }
      Object.values(o).forEach(rewrite);
    }
  };
  assign(copy);
  rewrite(copy);
  return copy;
}

/**
 * Copies an item next to the original. Screens, elements and rules get new
 * ids throughout (ids are unique per device flow); a scene keeps the ids
 * inside it, which are unique per scene, and gets a new one of its own.
 */
export function duplicate(project: Project, ref: ItemRef, ids: IdSource): EditResult {
  if (ref.kind === 'participant' || ref.kind === 'device' || ref.kind === 'media' || ref.kind === 'system') {
    return { status: 'refused', notice: notice('fieldNotEditable', { kind: ref.kind, field: 'duplicate' }) };
  }
  const at = locate(project, ref);
  if (!at) return notFound(ref);
  let copy: Record<string, unknown>;
  if (ref.kind === 'screen' || ref.kind === 'element' || ref.kind === 'rule') copy = renewIds(at.item, ids);
  else copy = { ...cloneJson(at.item), id: ids.next() };
  if (ref.kind === 'take') copy['recordings'] = [];
  // Logs are stored by take id: the copy's takes need their own ids, and no recordings of the original.
  if (ref.kind === 'scene') copy['takes'] = (copy['takes'] as Scene['takes']).map((t) => ({ ...t, id: ids.next(), recordings: [] }));
  const tx = new Tx(project);
  const siblings = tx.get<Record<string, unknown>[]>(at.list);
  if (NAMED_UNIQUE.includes(ref.kind) && typeof copy['name'] === 'string') {
    copy['name'] = uniqueName(copy['name'], siblings.map((x) => String(x['name'])));
  }
  tx.insert(at.list, at.index + 1, copy);
  return done(tx, label('duplicate', { kind: ref.kind, id: String(copy['id']), name: nameOf(copy) }));
}

export interface NewScene {
  id: string;
  name: string;
  locale: string;
  fiction: Fiction;
  /** Each device of the scene: an empty map, or its flow copied from another scene it takes part in. */
  flows: { deviceId: string; from: 'empty' | { sceneId: string } }[];
  /** Name of the start screen of an empty map (interface text, given by the caller). */
  firstScreenName: string;
  copyVariablesFrom?: string;
  copyMessagesFrom?: string;
}

/** "Nueva escena" (board AT). */
export function createScene(project: Project, spec: NewScene, ids: IdSource): EditResult {
  const participants: Participant[] = [];
  for (const flow of spec.flows) {
    if (!project.devices.some((d) => d.id === flow.deviceId)) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: flow.deviceId }) };
    if (flow.from === 'empty') {
      const screen: Screen = { id: ids.next(), name: spec.firstScreenName, kind: 'normal', mode: 'build', elements: [], rules: [] };
      participants.push({ deviceId: flow.deviceId, startScreenId: screen.id, screens: [screen], rules: [] });
    } else {
      const sceneId = flow.from.sceneId;
      const source = project.scenes.find((s) => s.id === sceneId)?.participants.find((p) => p.deviceId === flow.deviceId);
      if (!source) return { status: 'refused', notice: notice('notFound', { kind: 'participant', id: `${sceneId}/${flow.deviceId}` }) };
      participants.push(cloneJson(source));
    }
  }
  const from = (id: string | undefined) => (id === undefined ? undefined : project.scenes.find((s) => s.id === id));
  const variables = cloneJson(from(spec.copyVariablesFrom)?.variables ?? []);
  const messages = cloneJson(from(spec.copyMessagesFrom)?.messages ?? []);
  const commands: Scene['commands'] = [];
  // A copied flow brings the variables, messages and orders its rules use, so none is left pointing at nothing.
  for (const flow of spec.flows) {
    if (flow.from === 'empty') continue;
    const source = from(flow.from.sceneId)!;
    const p = source.participants.find((x) => x.deviceId === flow.deviceId)!;
    for (const { list, def } of usedDefs(p, source, { variables, messages, commands })) (list === 'variables' ? variables : list === 'messages' ? messages : commands).push(def as never);
  }
  const scene: Scene = {
    id: spec.id,
    name: uniqueName(spec.name, project.scenes.map((s) => s.name)),
    locale: spec.locale,
    fiction: cloneJson(spec.fiction),
    participants,
    variables,
    messages,
    commands,
    takes: [],
    recordInputs: true,
    slate: { enabled: false, durationUs: 500_000, layout: 'full', size: 0.25, deviceIds: [] },
  };
  const r = create(project, { kind: 'project' }, 'scene', scene as unknown as Record<string, unknown>);
  if (r.status === 'ok') r.change.label = label('createScene', { kind: 'scene', id: scene.id, name: scene.name });
  return r;
}

function collectIds(node: unknown, keys: readonly string[], out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((x) => collectIds(x, keys, out));
  else if (node && typeof node === 'object') {
    for (const [k, x] of Object.entries(node)) {
      if (keys.includes(k) && typeof x === 'string') out.add(x);
      collectIds(x, keys, out);
    }
  }
  return out;
}

type SceneDefs = Pick<Scene, 'variables' | 'messages' | 'commands'>;

/** Copies of the variables, messages and orders a flow uses that `target` lacks, each with a name of its own there. */
function usedDefs(p: Participant, source: SceneDefs, target: SceneDefs): { list: keyof SceneDefs; def: SceneDefs[keyof SceneDefs][number] }[] {
  const used = collectIds(p, ['variableId', 'variable', 'messageId', 'commandId']);
  return (['variables', 'messages', 'commands'] as const).flatMap((list) => {
    const names = target[list].map((x) => x.name);
    return source[list]
      .filter((def) => used.has(def.id) && !target[list].some((x) => x.id === def.id))
      .map((def) => {
        const name = uniqueName(def.name, names);
        names.push(name);
        return { list, def: { ...cloneJson(def), name } };
      });
  });
}

/**
 * "Añadir a esta escena": a device of the project that is not in the scene
 * joins it with an empty map or its flow copied from another scene. The
 * copied flow brings the variables, messages and orders it uses that the scene
 * lacks; one whose name the scene already has gets "(2)".
 */
export function addToScene(project: Project, sceneId: string, deviceId: string, start: 'empty' | { sceneId: string }, firstScreenName: string, ids: IdSource): EditResult {
  const s = project.scenes.findIndex((x) => x.id === sceneId);
  if (s < 0) return { status: 'refused', notice: notice('notFound', { kind: 'scene', id: sceneId }) };
  const device = project.devices.find((d) => d.id === deviceId);
  if (!device) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: deviceId }) };
  const scene = project.scenes[s]!;
  if (scene.participants.some((p) => p.deviceId === deviceId)) return { status: 'refused', notice: notice('alreadyInScene', { sceneId, deviceId }) };
  const tx = new Tx(project);
  if (start === 'empty') {
    const screen: Screen = { id: ids.next(), name: firstScreenName, kind: 'normal', mode: 'build', elements: [], rules: [] };
    tx.push(['scenes', s, 'participants'], { deviceId, startScreenId: screen.id, screens: [screen], rules: [] } satisfies Participant);
  } else {
    const source = project.scenes.find((x) => x.id === start.sceneId);
    const p = source?.participants.find((x) => x.deviceId === deviceId);
    if (!source || !p) return { status: 'refused', notice: notice('notFound', { kind: 'participant', id: `${start.sceneId}/${deviceId}` }) };
    tx.push(['scenes', s, 'participants'], cloneJson(p));
    for (const { list, def } of usedDefs(p, source, scene)) tx.push(['scenes', s, list], def);
  }
  return done(tx, label('addToScene', { kind: 'participant', id: deviceId, name: device.name }));
}

export interface NewDevice {
  device: Device;
  /** Scene being edited: the device takes part in it. */
  sceneId: string;
  /** "Empezar con" (board AF): an empty map, or a copy of another device's flows. */
  start: 'empty' | { fromDeviceId: string };
  /** Name of the start screen of an empty map (interface text, given by the caller). */
  firstScreenName: string;
  /** A built-in pack the project does not refer to yet, which the device uses: it joins the project in the same step. */
  system?: Project['systems'][number];
}

/**
 * "Añadir dispositivo" (board AF), one history step. Copying takes the other
 * device's flow in every scene it is in; ids inside a flow are unique per
 * flow, so the copies keep them. The scene being edited always gets a flow:
 * an empty map if the other device is not in it.
 */
export function createDevice(project: Project, spec: NewDevice, ids: IdSource): EditResult {
  const device = { ...spec.device, name: uniqueName(spec.device.name, project.devices.map((d) => d.name)) };
  const bad = invalid('device', device);
  if (bad) return bad;
  if (project.devices.some((d) => d.id === device.id)) return { status: 'refused', notice: notice('duplicateId', { kind: 'device', id: device.id }) };
  const current = project.scenes.findIndex((s) => s.id === spec.sceneId);
  if (current < 0) return { status: 'refused', notice: notice('notFound', { kind: 'scene', id: spec.sceneId }) };
  const from = spec.start === 'empty' ? null : spec.start.fromDeviceId;
  if (from !== null && !project.devices.some((d) => d.id === from)) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: from }) };

  const tx = new Tx(project);
  if (spec.system && !spec.system.pack && spec.system.id === device.profile.systemId && !project.systems.some((x) => x.id === spec.system!.id)) tx.push(['systems'], spec.system);
  tx.push(['devices'], device);
  project.scenes.forEach((scene, s) => {
    const source = from === null ? undefined : scene.participants.find((p) => p.deviceId === from);
    if (source) tx.push(['scenes', s, 'participants'], { ...cloneJson(source), deviceId: device.id });
    else if (s === current) {
      const screen: Screen = { id: ids.next(), name: spec.firstScreenName, kind: 'normal', mode: 'build', elements: [], rules: [] };
      tx.push(['scenes', s, 'participants'], { deviceId: device.id, startScreenId: screen.id, screens: [screen], rules: [] } satisfies Participant);
    }
  });
  return done(tx, label('createDevice', { kind: 'device', id: device.id, name: device.name }));
}

