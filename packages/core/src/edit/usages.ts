// SPDX-License-Identifier: GPL-3.0-or-later
// Where something is used, so deleting it can first say where and how many
// times (board BC, panel Medios). The trash is not searched.
import type { Project } from '../model/schema.ts';
import type { Path } from './tx.ts';

export type UsageTarget =
  | { kind: 'media'; id: string }
  | { kind: 'system'; id: string }
  | { kind: 'device'; id: string }
  | { kind: 'screen'; sceneId: string; deviceId: string; id: string }
  | { kind: 'variable' | 'message' | 'command'; sceneId: string; id: string };

export interface Usage {
  /** Path in project.json of the object that holds the reference. */
  path: Path;
  /** Field that holds it. */
  field: string;
  sceneId?: string;
  deviceId?: string;
  screenId?: string;
  elementId?: string;
  ruleId?: string;
}

const MEDIA_KEYS = ['mediaId', 'iconMediaId', 'backgroundMediaId', 'imageMediaId'];

type Obj = Record<string, unknown>;

function walk(node: unknown, path: Path, visit: (o: Obj, path: Path) => void): void {
  if (Array.isArray(node)) node.forEach((x, i) => walk(x, [...path, i], visit));
  else if (node && typeof node === 'object') {
    visit(node as Obj, path);
    for (const [k, x] of Object.entries(node as Obj)) walk(x, [...path, k], visit);
  }
}

/** Ids of the scene, device, screen, element and rule a path goes through. */
function context(project: Project, path: Path): Omit<Usage, 'path' | 'field'> {
  const out: Omit<Usage, 'path' | 'field'> = {};
  let node: unknown = project;
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]!;
    node = (node as Obj)[seg as string];
    const owner = path[i - 1];
    if (typeof seg !== 'number' || !node || typeof node !== 'object') continue;
    const o = node as Obj;
    if (owner === 'scenes') out.sceneId = o['id'] as string;
    else if (owner === 'participants') out.deviceId = o['deviceId'] as string;
    else if (owner === 'screens') out.screenId = o['id'] as string;
    else if (owner === 'elements') out.elementId = o['id'] as string;
    else if (owner === 'rules') out.ruleId = o['id'] as string;
  }
  return out;
}

/**
 * Where one value of a variable is written down: conditions that compare with
 * it, actions that set it, takes that start with it and the variable's own
 * initial value (field `initial`). Used before removing or renaming an option.
 */
export function valueUsages(project: Project, sceneId: string, variableId: string, value: boolean | number | string): Usage[] {
  const out: Usage[] = [];
  const s = project.scenes.findIndex((x) => x.id === sceneId);
  if (s < 0) return out;
  const scene = project.scenes[s]!;
  const add = (path: Path, field: string) => out.push({ path, field, ...context(project, path) });
  const d = scene.variables.findIndex((x) => x.id === variableId);
  if (d >= 0 && scene.variables[d]!.initial === value) add(['scenes', s, 'variables', d], 'initial');
  walk(scene, ['scenes', s], (o, path) => {
    if ((o['type'] === 'compare' || o['type'] === 'setVariable') && o['variableId'] === variableId && o['value'] === value) add(path, 'value');
    const vars = o['variables'];
    if (path.at(-1) === 'initial' && vars && typeof vars === 'object' && (vars as Obj)[variableId] === value) add(path, 'variables');
  });
  return out;
}

export function usages(project: Project, target: UsageTarget): Usage[] {
  const out: Usage[] = [];
  const add = (path: Path, field: string) => out.push({ path, field, ...context(project, path) });
  const id = target.id;

  if (target.kind === 'media' || target.kind === 'system' || target.kind === 'device') {
    const keys = target.kind === 'media' ? MEDIA_KEYS : target.kind === 'system' ? ['systemId'] : ['deviceId', 'from', 'to'];
    const root = { ...project, trash: [] };
    walk(root, [], (o, path) => {
      for (const k of keys) if (o[k] === id) add(path, k);
      if (target.kind === 'device') {
        if (Array.isArray(o['deviceIds']) && o['deviceIds'].includes(id)) add(path, 'deviceIds');
        const starts = o['startScreens'];
        if (starts && typeof starts === 'object' && id in (starts as Obj)) add(path, 'startScreens');
      }
    });
    return out;
  }

  const s = project.scenes.findIndex((x) => x.id === target.sceneId);
  if (s < 0) return out;
  const scene = project.scenes[s]!;

  if (target.kind === 'screen') {
    const p = scene.participants.findIndex((x) => x.deviceId === target.deviceId);
    if (p >= 0) {
      walk(scene.participants[p], ['scenes', s, 'participants', p], (o, path) => {
        if (o['screenId'] === id) add(path, 'screenId');
        if (o['startScreenId'] === id) add(path, 'startScreenId');
      });
    }
    scene.takes.forEach((take, t) => {
      if (take.initial.startScreens[target.deviceId] === id) add(['scenes', s, 'takes', t, 'initial'], 'startScreens');
    });
    return out;
  }

  const key = target.kind === 'variable' ? 'variableId' : target.kind === 'message' ? 'messageId' : 'commandId';
  walk(scene, ['scenes', s], (o, path) => {
    if (o[key] === id) add(path, key);
    if (target.kind === 'variable') {
      if (o['variable'] === id) add(path, 'variable');
      const vars = o['variables'];
      if (path.at(-1) === 'initial' && vars && typeof vars === 'object' && id in (vars as Obj)) add(path, 'variables');
    }
  });
  return out;
}
