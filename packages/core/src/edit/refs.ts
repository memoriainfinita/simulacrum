// SPDX-License-Identifier: GPL-3.0-or-later
// Where each editable thing lives in project.json. Edits name things by id;
// the path with array indexes is found at the moment of the edit.
import type { Project } from '../model/schema.ts';
import type { Path } from './tx.ts';

export type Ref =
  /** The project's own fields (its name). */
  | { kind: 'project' }
  | { kind: 'scene'; sceneId: string }
  | { kind: 'device'; deviceId: string }
  | { kind: 'media'; mediaId: string }
  | { kind: 'system'; systemId: string }
  | { kind: 'participant'; sceneId: string; deviceId: string }
  | { kind: 'screen'; sceneId: string; deviceId: string; screenId: string }
  | { kind: 'element'; sceneId: string; deviceId: string; screenId: string; elementId: string }
  /** Device rule without screenId; screen rule with screenId; element rule with both. */
  | { kind: 'rule'; sceneId: string; deviceId: string; screenId?: string; elementId?: string; ruleId: string }
  | { kind: 'variable' | 'message' | 'command' | 'take'; sceneId: string; id: string };

export type RefKind = Ref['kind'];
/** Kinds that are items of a list. */
export type ItemKind = Exclude<RefKind, 'project'>;
export type ItemRef = Exclude<Ref, { kind: 'project' }>;

/** Where the list holding an item is, for creating a new one in it. */
export type Parent =
  | { kind: 'project' }
  | { kind: 'scene'; sceneId: string }
  | { kind: 'participant'; sceneId: string; deviceId: string }
  | { kind: 'screen'; sceneId: string; deviceId: string; screenId: string }
  | { kind: 'element'; sceneId: string; deviceId: string; screenId: string; elementId: string };

export interface Located {
  /** Path of the list that holds the item. */
  list: Path;
  index: number;
  item: { id?: string; name?: string } & Record<string, unknown>;
}

const indexBy = <T>(list: readonly T[] | undefined, match: (x: T) => boolean): number => (list ? list.findIndex(match) : -1);

/** Path of an existing container (scene, participant, screen, element), or null. */
export function pathOf(project: Project, parent: Parent): Path | null {
  if (parent.kind === 'project') return [];
  const s = indexBy(project.scenes, (x) => x.id === parent.sceneId);
  if (s < 0) return null;
  if (parent.kind === 'scene') return ['scenes', s];
  const scene = project.scenes[s]!;
  const p = indexBy(scene.participants, (x) => x.deviceId === parent.deviceId);
  if (p < 0) return null;
  if (parent.kind === 'participant') return ['scenes', s, 'participants', p];
  const screens = scene.participants[p]!.screens;
  const sc = indexBy(screens, (x) => x.id === parent.screenId);
  if (sc < 0) return null;
  if (parent.kind === 'screen') return ['scenes', s, 'participants', p, 'screens', sc];
  const e = indexBy(screens[sc]!.elements, (x) => x.id === parent.elementId);
  return e < 0 ? null : ['scenes', s, 'participants', p, 'screens', sc, 'elements', e];
}

/** The list each kind of item lives in, under its parent. */
export const LIST_OF: Record<ItemKind, string> = {
  scene: 'scenes',
  device: 'devices',
  media: 'media',
  system: 'systems',
  participant: 'participants',
  screen: 'screens',
  element: 'elements',
  rule: 'rules',
  variable: 'variables',
  message: 'messages',
  command: 'commands',
  take: 'takes',
};

export function parentOf(ref: Exclude<Ref, { kind: 'project' }>): Parent {
  switch (ref.kind) {
    case 'scene':
    case 'device':
    case 'media':
    case 'system':
      return { kind: 'project' };
    case 'participant':
    case 'variable':
    case 'message':
    case 'command':
    case 'take':
      return { kind: 'scene', sceneId: ref.sceneId };
    case 'screen':
      return { kind: 'participant', sceneId: ref.sceneId, deviceId: ref.deviceId };
    case 'element':
      return { kind: 'screen', sceneId: ref.sceneId, deviceId: ref.deviceId, screenId: ref.screenId };
    case 'rule':
      if (ref.elementId !== undefined && ref.screenId !== undefined) {
        return { kind: 'element', sceneId: ref.sceneId, deviceId: ref.deviceId, screenId: ref.screenId, elementId: ref.elementId };
      }
      if (ref.screenId !== undefined) return { kind: 'screen', sceneId: ref.sceneId, deviceId: ref.deviceId, screenId: ref.screenId };
      return { kind: 'participant', sceneId: ref.sceneId, deviceId: ref.deviceId };
  }
}

export function idOf(ref: Ref): string {
  switch (ref.kind) {
    case 'project':
      return 'project';
    case 'scene':
      return ref.sceneId;
    case 'device':
    case 'participant':
      return ref.deviceId;
    case 'media':
      return ref.mediaId;
    case 'system':
      return ref.systemId;
    case 'screen':
      return ref.screenId;
    case 'element':
      return ref.elementId;
    case 'rule':
      return ref.ruleId;
    default:
      return ref.id;
  }
}

/** The key that identifies an item of this kind in its list. */
export const keyOf = (kind: ItemKind): 'id' | 'deviceId' => (kind === 'participant' ? 'deviceId' : 'id');

export function locate(project: Project, ref: Ref): Located | null {
  if (ref.kind === 'project') return null;
  const parent = pathOf(project, parentOf(ref));
  if (!parent) return null;
  const list: Path = [...parent, LIST_OF[ref.kind]];
  let node: unknown = project;
  for (const seg of list) node = (node as Record<string, unknown> | undefined)?.[seg as string];
  if (!Array.isArray(node)) return null;
  const key = keyOf(ref.kind);
  const id = idOf(ref);
  const index = node.findIndex((x: Record<string, unknown>) => x[key] === id);
  return index < 0 ? null : { list, index, item: node[index] as Located['item'] };
}
