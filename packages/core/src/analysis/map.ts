// SPDX-License-Identifier: GPL-3.0-or-later
// The flow map is not stored: arrows come from every rule that contains
// "Ir a pantalla"; rules that do not navigate are badges on their screen.
import type { Condition, Participant, Rule } from '../model/schema.ts';
import { actionsOf, rulesOf, type ActionPath, type RuleLevel } from '../model/walk.ts';

export const ANY_SCREEN = '*';

export interface MapEdge {
  /** Source screen, or ANY_SCREEN for device rules without "si está en X". */
  from: string;
  to: string;
  ruleId: string;
  level: RuleLevel;
  elementId?: string;
  /** Branch of a conditional: "si no" is 'else'. */
  branch: 'then' | 'else' | null;
  /** The "Ir a pantalla" that draws it, inside the rule's actions. */
  actionPath: ActionPath;
}

export interface Badge {
  /** null: device rule, shown in the device inspector. */
  screenId: string | null;
  ruleId: string;
  level: RuleLevel;
  elementId?: string;
  event: Rule['event']['type'];
}

export interface FlowMap {
  edges: MapEdge[];
  badges: Badge[];
  unreachable: string[];
}

/** Screens a device rule is limited to by its condition, or null for any screen. */
function screensOf(condition: Condition | undefined): string[] | null {
  if (!condition) return null;
  if (condition.type === 'onScreen') return [condition.screenId];
  if (condition.type === 'all') {
    for (const c of condition.of) {
      const found = screensOf(c);
      if (found) return found;
    }
    return null;
  }
  if (condition.type === 'any') {
    const all = condition.of.map(screensOf);
    return all.every((x) => x !== null) ? all.flat() as string[] : null;
  }
  return null;
}

export function flowMap(participant: Participant): FlowMap {
  const edges: MapEdge[] = [];
  const badges: Badge[] = [];
  for (const site of rulesOf(participant)) {
    const { rule, level } = site;
    const elementId = site.element?.id;
    const sources = level === 'device' ? screensOf(rule.condition) ?? [ANY_SCREEN] : [site.screen!.id];
    // A rule without an arrow of its own ("volver", "cerrar popup", a
    // notification) is a badge, so every rule is visible on the map.
    let hasEdge = false;
    for (const { action, branch, onNotificationTap, path } of actionsOf(rule.actions)) {
      if (action.type !== 'goTo') continue;
      // The notification is touched on whatever screen is showing by then.
      for (const from of onNotificationTap ? [ANY_SCREEN] : sources) {
        edges.push({ from, to: action.screenId, ruleId: rule.id, level, branch, actionPath: path, ...(elementId !== undefined ? { elementId } : {}) });
      }
      if (!onNotificationTap) hasEdge = true;
    }
    if (!hasEdge) {
      badges.push({
        screenId: level === 'device' ? null : site.screen!.id,
        ruleId: rule.id,
        level,
        event: rule.event.type,
        ...(elementId !== undefined ? { elementId } : {}),
      });
    }
  }

  const reached = new Set<string>([participant.startScreenId]);
  const queue = [participant.startScreenId];
  const fromAny = edges.filter((e) => e.from === ANY_SCREEN).map((e) => e.to);
  for (const to of fromAny) if (!reached.has(to)) (reached.add(to), queue.push(to));
  while (queue.length) {
    const current = queue.shift()!;
    for (const e of edges) {
      if (e.from === current && !reached.has(e.to)) {
        reached.add(e.to);
        queue.push(e.to);
      }
    }
  }
  const unreachable = participant.screens.map((s) => s.id).filter((id) => !reached.has(id));
  return { edges, badges, unreachable };
}

export interface MapPosition {
  x: number;
  y: number;
  /** false: the screen has no saved position and the map placed it. */
  saved: boolean;
}

/**
 * Where each screen goes in the map: its saved position, or, without one,
 * next to the screen before it in the list (one `stepX` to the right), so a
 * new screen appears beside the last one and nothing else moves.
 */
export function mapPositions(participant: Participant, stepX: number): Record<string, MapPosition> {
  const out: Record<string, MapPosition> = {};
  let last: { x: number; y: number } | null = null;
  for (const screen of participant.screens) {
    const pos: MapPosition = screen.map ? { ...screen.map, saved: true } : { x: last ? last.x + stepX : 0, y: last ? last.y : 0, saved: false };
    out[screen.id] = pos;
    last = pos;
  }
  return out;
}

