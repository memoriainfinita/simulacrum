// SPDX-License-Identifier: GPL-3.0-or-later
// Rule edits that are more than changing a field (board AU): connecting two
// screens from the map, moving a rule to another place (the screen, one of its
// elements or the device) and taking one action out of a rule. Each is one
// step of the history.
import { eventFiresAt } from '../format/integrity.ts';
import type { Action, Element, Project, Rule, RuleEvent, Screen } from '../model/schema.ts';
import type { ActionPath, RuleLevel } from '../model/walk.ts';
import { notice } from '../notice.ts';
import type { EditResult } from './history.ts';
import { done, invalid } from './ops.ts';
import { locate, pathOf, type ItemRef, type Parent } from './refs.ts';
import { Tx, type Path } from './tx.ts';

export type RuleRef = Extract<ItemRef, { kind: 'rule' }>;

/** Where a rule lives within a device's flow: the device (no screenId), a screen, or an element of it. */
export interface RulePlace {
  screenId?: string;
  elementId?: string;
}

const levelOf = (place: RulePlace): RuleLevel => (place.elementId !== undefined ? 'element' : place.screenId !== undefined ? 'screen' : 'device');

function parentFor(sceneId: string, deviceId: string, place: RulePlace): Parent {
  if (place.screenId !== undefined && place.elementId !== undefined) return { kind: 'element', sceneId, deviceId, screenId: place.screenId, elementId: place.elementId };
  if (place.screenId !== undefined) return { kind: 'screen', sceneId, deviceId, screenId: place.screenId };
  return { kind: 'participant', sceneId, deviceId };
}

/** The screen and element of a place, to check what fires there. */
function placeItems(project: Project, sceneId: string, deviceId: string, place: RulePlace): { screen?: Screen; element?: Element } | null {
  const p = project.scenes.find((s) => s.id === sceneId)?.participants.find((x) => x.deviceId === deviceId);
  if (!p) return null;
  if (place.screenId === undefined) return {};
  const screen = p.screens.find((s) => s.id === place.screenId);
  if (!screen) return null;
  if (place.elementId === undefined) return { screen };
  const element = screen.elements.find((e) => e.id === place.elementId);
  return element ? { screen, element } : null;
}

const refusedLevel = (event: RuleEvent, place: RulePlace): EditResult => ({ status: 'refused', notice: notice('ruleLevelRefused', { event: event.type, level: levelOf(place) }) });

/**
 * A new rule on `from` (the screen, or one of its elements) that goes to
 * `toScreenId` on `event`: what dragging from a screen's handle to another
 * draws. Refused when the engine would never deliver that event there.
 */
export function connectScreens(project: Project, from: { sceneId: string; deviceId: string; screenId: string; elementId?: string }, toScreenId: string, event: RuleEvent, ruleId: string): EditResult {
  const place: RulePlace = { screenId: from.screenId, ...(from.elementId !== undefined ? { elementId: from.elementId } : {}) };
  const items = placeItems(project, from.sceneId, from.deviceId, place);
  if (!items) return { status: 'refused', notice: notice('notFound', { kind: from.elementId !== undefined ? 'element' : 'screen', id: from.elementId ?? from.screenId }) };
  const target = project.scenes.find((s) => s.id === from.sceneId)?.participants.find((x) => x.deviceId === from.deviceId)?.screens.find((s) => s.id === toScreenId);
  if (!target) return { status: 'refused', notice: notice('notFound', { kind: 'screen', id: toScreenId }) };
  if (!eventFiresAt(event.type, levelOf(place), items.element)) return refusedLevel(event, place);
  const rule: Rule = { id: ruleId, event, actions: [{ type: 'goTo', screenId: toScreenId }] };
  const bad = invalid('rule', rule);
  if (bad) return bad;
  const base = pathOf(project, parentFor(from.sceneId, from.deviceId, place))!;
  const tx = new Tx(project);
  tx.push([...base, 'rules'], rule);
  return done(tx, { code: 'connect', params: { from: items.screen!.name, to: target.name } });
}

/** Moves a rule to another place of the same device's flow, at the end of its list. */
export function moveRule(project: Project, ref: RuleRef, to: RulePlace): EditResult {
  const at = locate(project, ref);
  if (!at) return { status: 'refused', notice: notice('notFound', { kind: 'rule', id: ref.ruleId }) };
  const rule = at.item as unknown as Rule;
  const items = placeItems(project, ref.sceneId, ref.deviceId, to);
  if (!items) return { status: 'refused', notice: notice('notFound', { kind: to.elementId !== undefined ? 'element' : 'screen', id: to.elementId ?? to.screenId ?? ref.deviceId }) };
  if (!eventFiresAt(rule.event.type, levelOf(to), items.element)) return refusedLevel(rule.event, to);
  const target = [...pathOf(project, parentFor(ref.sceneId, ref.deviceId, to))!, 'rules'];
  if (JSON.stringify(target) === JSON.stringify(at.list)) return { status: 'ok', change: { project, patches: [], inverse: [], label: { code: 'moveRule', params: { id: ref.ruleId } } } };
  const tx = new Tx(project);
  tx.remove(at.list, at.index);
  tx.push(target, rule);
  return done(tx, { code: 'moveRule', params: { id: ref.ruleId, level: levelOf(to), ...(rule.name !== undefined ? { name: rule.name } : {}) } });
}

/** The path in the project of the list an action is in, and its index there. */
function actionSlot(rulePath: Path, path: ActionPath): { list: Path; index: number } {
  return { list: [...rulePath, 'actions', ...path.slice(0, -1)], index: path.at(-1) as number };
}

/**
 * Takes one action out of a rule (Supr on an arrow of the map). A rule left
 * with no actions at all goes with it: an arrow was all there was of it.
 */
export function removeAction(project: Project, ref: RuleRef, path: ActionPath): EditResult {
  const at = locate(project, ref);
  if (!at) return { status: 'refused', notice: notice('notFound', { kind: 'rule', id: ref.ruleId }) };
  const rule = at.item as unknown as Rule;
  const tx = new Tx(project);
  const rulePath: Path = [...at.list, at.index];
  const { list, index } = actionSlot(rulePath, path);
  const actions = tx.get<Action[] | undefined>(list);
  const action = actions?.[index];
  if (!action || typeof index !== 'number') return { status: 'refused', notice: notice('notFound', { kind: 'action', id: path.join('.') }) };
  if (path.length === 1 && rule.actions.length === 1) {
    tx.remove(at.list, at.index);
    return done(tx, { code: 'remove', params: { kind: 'rule', id: ref.ruleId, ...(rule.name !== undefined ? { name: rule.name } : {}) } });
  }
  tx.remove(list, index);
  return done(tx, { code: 'removeAction', params: { id: ref.ruleId, type: action.type } });
}

/** Reads the action at a path, or undefined. */
export function actionAt(actions: readonly Action[], path: ActionPath): Action | undefined {
  let list: readonly Action[] = actions;
  let found: Action | undefined;
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]!;
    if (typeof seg === 'number') {
      found = list[seg];
      if (!found) return undefined;
    } else {
      const next = (found as Record<string, unknown> | undefined)?.[seg];
      if (!Array.isArray(next)) return undefined;
      list = next as Action[];
      found = undefined;
    }
  }
  return found;
}
