// SPDX-License-Identifier: GPL-3.0-or-later
// Edits of a component of a pack the project carries (board V): its parts
// (add, remove, move, nest), each part's style at rest or what a state
// changes over it, its content, and the component's own data. Each edit
// changes only that place of the pack and checks the pack against its schema.
import * as v from 'valibot';
import type { Project } from '../model/schema.ts';
import { ComponentSchema, SystemPackSchema, componentClash, isSafeCss, type Component, type ComponentRole, type Part, type PartStyle, type SystemPack } from '../model/system.ts';
import { notice } from '../notice.ts';
import type { EditResult } from './history.ts';
import { done } from './ops.ts';
import { Tx, type Path } from './tx.ts';

export type PartState = 'rest' | 'hover' | 'pressed' | 'dismissed';
type StyleKey = keyof PartStyle;

interface At {
  sys: number;
  comp: number;
  pack: SystemPack;
  name: string;
  component: Component;
  base: Path;
}

function componentAt(project: Project, systemId: string, componentId: string): At | EditResult {
  const sys = project.systems.findIndex((s) => s.id === systemId);
  if (sys < 0) return { status: 'refused', notice: notice('notFound', { kind: 'system', id: systemId }) };
  const ref = project.systems[sys]!;
  if (!ref.pack) return { status: 'refused', notice: notice('packNotEditable', { systemId }) };
  const comp = ref.pack.components.findIndex((c) => c.id === componentId);
  if (comp < 0) return { status: 'refused', notice: notice('notFound', { kind: 'component', id: componentId }) };
  return { sys, comp, pack: ref.pack, name: ref.name, component: ref.pack.components[comp]!, base: ['systems', sys, 'pack', 'components', comp] };
}

/** Path of a part inside its component (from `root`), and the part. */
export function partPath(root: Part, id: string, at: Path = ['root']): { path: Path; part: Part } | null {
  if (root.id === id) return { path: at, part: root };
  const kids = root.children ?? [];
  for (let i = 0; i < kids.length; i++) {
    const found = partPath(kids[i]!, id, [...at, 'children', i]);
    if (found) return found;
  }
  return null;
}

/** The part whose children hold this one, and where. */
function parentOf(root: Part, id: string): { parent: Part; index: number } | null {
  const kids = root.children ?? [];
  const index = kids.findIndex((c) => c.id === id);
  if (index >= 0) return { parent: root, index };
  for (const c of kids) {
    const found = parentOf(c, id);
    if (found) return found;
  }
  return null;
}

const ids = (p: Part, out = new Set<string>()): Set<string> => {
  out.add(p.id);
  p.children?.forEach((c) => ids(c, out));
  return out;
};

function checked(at: At, component: Component, systemId: string): EditResult | null {
  const components = at.pack.components.map((c, i) => (i === at.comp ? component : c));
  const r = v.safeParse(SystemPackSchema, { ...at.pack, components });
  if (r.success) return null;
  const issue = r.issues[0]!;
  return { status: 'refused', notice: notice('invalidEdit', { kind: 'system', id: systemId, path: v.getDotPath(issue) ?? '', message: issue.message }) };
}

const label = (code: string, at: At, systemId: string) => ({ code, params: { kind: 'system', id: systemId, name: at.name, role: at.component.role, componentId: at.component.id } });

/** A string of a style value that would reach CSS as it is. */
function unsafe(value: unknown): boolean {
  if (typeof value === 'string') return !isSafeCss(value);
  if (Array.isArray(value)) return value.some(unsafe);
  return false;
}

/** Rebuilds the tree with one part replaced (or removed, with `null`). */
function replacePart(root: Part, id: string, next: Part | null): Part {
  if (root.id === id) return next ?? root;
  if (!root.children) return root;
  const children = root.children.flatMap((c) => (c.id === id ? (next ? [next] : []) : [replacePart(c, id, next)]));
  return { ...root, children };
}

/**
 * Sets a style value of a part: at rest, or what a state changes over rest
 * (`undefined` takes the change back, and a state left with no change goes).
 */
export function setPartStyle(project: Project, systemId: string, componentId: string, partId: string, state: PartState, key: StyleKey, value: PartStyle[StyleKey] | undefined): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  const found = partPath(at.component.root, partId);
  if (!found) return { status: 'refused', notice: notice('notFound', { kind: 'part', id: partId }) };
  if (unsafe(value)) return { status: 'refused', notice: notice('unsafeValue', { group: key, role: partId }) };
  const part = found.part;
  let next: Part;
  if (state === 'rest') {
    const style = { ...part.style, [key]: value };
    if (value === undefined) delete style[key];
    next = { ...part, style };
  } else {
    const over: PartStyle = { ...part.states?.[state], [key]: value };
    if (value === undefined) delete over[key];
    const states = { ...part.states, [state]: over };
    if (Object.keys(over).length === 0) delete states[state];
    next = { ...part, states };
    if (Object.keys(states).length === 0) delete next.states;
  }
  if (next.style && Object.keys(next.style).length === 0) delete next.style;
  const component = { ...at.component, root: replacePart(at.component.root, partId, next) };
  const bad = checked(at, component, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set([...at.base, ...found.path], next);
  return done(tx, label('partStyle', at, systemId));
}

/** Changes what a part shows: its text (literal or slot), icon or image. */
export function setPartContent(project: Project, systemId: string, componentId: string, partId: string, fields: { text?: Part['text'] | undefined; icon?: Part['icon'] | undefined; image?: Part['image'] | undefined }): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  const found = partPath(at.component.root, partId);
  if (!found) return { status: 'refused', notice: notice('notFound', { kind: 'part', id: partId }) };
  const next = { ...found.part, ...fields } as Part;
  for (const k of ['text', 'icon', 'image'] as const) if (k in fields && fields[k] === undefined) delete next[k];
  const component = { ...at.component, root: replacePart(at.component.root, partId, next) };
  const bad = checked(at, component, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set([...at.base, ...found.path], next);
  return done(tx, label('partContent', at, systemId));
}

/** Adds a part inside a box, at `index` (the end by default). Its id must be new in the component. */
export function addPart(project: Project, systemId: string, componentId: string, parentId: string, part: Part, index?: number): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  const found = partPath(at.component.root, parentId);
  if (!found) return { status: 'refused', notice: notice('notFound', { kind: 'part', id: parentId }) };
  if (found.part.kind !== 'box') return { status: 'refused', notice: notice('invalidEdit', { kind: 'part', id: parentId, path: 'children', message: 'only a box holds parts' }) };
  const taken = ids(at.component.root);
  if ([...ids(part)].some((id) => taken.has(id))) return { status: 'refused', notice: notice('duplicateId', { kind: 'part', id: part.id }) };
  const kids = found.part.children ?? [];
  const at_ = Math.max(0, Math.min(kids.length, index ?? kids.length));
  const next: Part = { ...found.part, children: [...kids.slice(0, at_), part, ...kids.slice(at_)] };
  const component = { ...at.component, root: replacePart(at.component.root, parentId, next) };
  const bad = checked(at, component, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  if (found.part.children) tx.insert([...at.base, ...found.path, 'children'], at_, part);
  else tx.set([...at.base, ...found.path, 'children'], [part]);
  return done(tx, label('addPart', at, systemId));
}

/** Takes a part and everything inside it out; the root stays. */
export function removePart(project: Project, systemId: string, componentId: string, partId: string): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  if (at.component.root.id === partId) return { status: 'refused', notice: notice('invalidEdit', { kind: 'part', id: partId, path: 'root', message: 'the root stays' }) };
  const parent = parentOf(at.component.root, partId);
  if (!parent) return { status: 'refused', notice: notice('notFound', { kind: 'part', id: partId }) };
  const path = partPath(at.component.root, parent.parent.id)!.path;
  const tx = new Tx(project);
  tx.remove([...at.base, ...path, 'children'], parent.index);
  return done(tx, label('removePart', at, systemId));
}

/**
 * Moves a part into a box at `index` (counted among that box's children
 * without the part): reorders it, nests it, or takes it out. Never into
 * itself or a part inside it.
 */
export function movePart(project: Project, systemId: string, componentId: string, partId: string, parentId: string, index: number): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  const root = at.component.root;
  const from = parentOf(root, partId);
  const moving = partPath(root, partId);
  const target = partPath(root, parentId);
  if (!from || !moving || !target) return { status: 'refused', notice: notice('notFound', { kind: 'part', id: from ? parentId : partId }) };
  if (target.part.kind !== 'box' || ids(moving.part).has(parentId)) return { status: 'refused', notice: notice('invalidEdit', { kind: 'part', id: partId, path: 'children', message: 'not into itself or a part that is not a box' }) };
  const without = replacePart(root, partId, null);
  const box = partPath(without, parentId)!.part;
  const kids = box.children ?? [];
  const i = Math.max(0, Math.min(kids.length, index));
  if (from.parent.id === parentId && from.index === i) return { status: 'refused', notice: notice('invalidEdit', { kind: 'part', id: partId, path: 'children', message: 'unchanged' }) };
  const next = replacePart(without, parentId, { ...box, children: [...kids.slice(0, i), moving.part, ...kids.slice(i)] });
  const component = { ...at.component, root: next };
  const bad = checked(at, component, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set([...at.base, 'root'], next);
  return done(tx, label('movePart', at, systemId));
}

/** The component's device types and how it appears. */
export function setComponentFields(project: Project, systemId: string, componentId: string, fields: { deviceTypes?: Component['deviceTypes']; enter?: Component['enter'] | undefined }): EditResult {
  const at = componentAt(project, systemId, componentId);
  if ('status' in at) return at;
  const component = { ...at.component, ...fields } as Component;
  if ('enter' in fields && fields.enter === undefined) delete component.enter;
  const bad = checked(at, component, systemId);
  if (bad) return bad;
  const tx = new Tx(project);
  for (const [k, x] of Object.entries(fields)) tx.set([...at.base, k], x);
  return done(tx, label('componentData', at, systemId));
}

/** Adds a component for a role the pack lacks on some of its device types: a box to fill. */
export function addComponent(project: Project, systemId: string, component: Component): EditResult {
  const sys = project.systems.findIndex((s) => s.id === systemId);
  if (sys < 0) return { status: 'refused', notice: notice('notFound', { kind: 'system', id: systemId }) };
  const ref = project.systems[sys]!;
  if (!ref.pack) return { status: 'refused', notice: notice('packNotEditable', { systemId }) };
  if (!v.safeParse(ComponentSchema, component).success) return { status: 'refused', notice: notice('invalidEdit', { kind: 'component', id: String((component as { role?: string }).role), path: '', message: 'invalid' }) };
  if (componentClash([...ref.pack.components, component])) return { status: 'refused', notice: notice('duplicateId', { kind: 'component', id: component.id }) };
  const tx = new Tx(project);
  tx.push(['systems', sys, 'pack', 'components'], component);
  return done(tx, { code: 'addComponent', params: { kind: 'system', id: systemId, name: ref.name, role: component.role, componentId: component.id } });
}

/** A free id for a new component of this role in the pack: the role, or the role and a number. */
export function freeComponentId(pack: SystemPack, role: ComponentRole): string {
  const taken = new Set(pack.components.map((c) => c.id));
  let id: string = role;
  for (let n = 2; taken.has(id); n++) id = `${role}-${n}`;
  return id;
}
