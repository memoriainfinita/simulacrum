// SPDX-License-Identifier: GPL-3.0-or-later
// The map of one device's flow (board A) as plain data: a node per screen,
// an arrow per "Ir a pantalla" with its label, and the rules without an arrow
// as badges. Pure, so the tests read it without drawing React Flow.
import { ANY_SCREEN, flowMap, mapPositions, rulesOf, type ActionPath, type Badge, type Participant, type Project, type Rule, type Scene, type Screen } from '@simulacrum/core';
import type { Texts } from '../i18n.ts';
import { describeEvent, namesFor, type Names } from './words.ts';

/** Distance between screens the map places by itself. */
export const STEP_X = 200;
export const NODE_W = 132;

export type ScreenNodeData = {
  screen: Screen;
  start: boolean;
  unreachable: boolean;
  /** Rules on this screen or its elements with no arrow of their own. */
  badges: { ruleId: string; text: string }[];
};

export interface MapNodeModel {
  id: string;
  kind: 'screen' | 'any';
  x: number;
  y: number;
  /** The position was saved by the author (screen.map). */
  saved: boolean;
  data: ScreenNodeData | null;
}

export type MapEdgeModel = {
  id: string;
  source: string;
  target: string;
  label: string;
  /** Branch of a conditional or a rule with a condition: drawn dashed. */
  conditional: boolean;
  ruleId: string;
  /** The "Ir a pantalla" it draws, inside its rule: what Supr takes out. */
  actionPath: ActionPath;
}

export interface MapModel {
  nodes: MapNodeModel[];
  edges: MapEdgeModel[];
  /** Device rules without an arrow, for the device inspector. */
  deviceBadges: { ruleId: string; text: string }[];
}

export const ANY_NODE = ANY_SCREEN;

function badgeText(b: Badge, rule: Rule, w: Texts, n: Names): string {
  const event = describeEvent(rule.event, w, n);
  return b.elementId === undefined ? event : `${event} · ${n.element(b.elementId)}`;
}

export function mapModel(project: Project, scene: Scene, participant: Participant, w: Texts): MapModel {
  const n = namesFor(project, scene, participant, w.systemNames, w);
  const flow = flowMap(participant);
  const rules = new Map<string, Rule>();
  for (const site of rulesOf(participant)) rules.set(site.rule.id, site.rule);
  const positions = mapPositions(participant, STEP_X);
  const unreachable = new Set(flow.unreachable);

  const badgesBy = new Map<string, ScreenNodeData['badges']>();
  const deviceBadges: MapModel['deviceBadges'] = [];
  for (const b of flow.badges) {
    const entry = { ruleId: b.ruleId, text: badgeText(b, rules.get(b.ruleId)!, w, n) };
    if (b.screenId === null) deviceBadges.push(entry);
    else badgesBy.set(b.screenId, [...(badgesBy.get(b.screenId) ?? []), entry]);
  }

  const nodes: MapNodeModel[] = participant.screens.map((screen) => {
    const pos = positions[screen.id]!;
    return {
      id: screen.id,
      kind: 'screen',
      x: pos.x,
      y: pos.y,
      saved: pos.saved,
      data: { screen, start: screen.id === participant.startScreenId, unreachable: unreachable.has(screen.id), badges: badgesBy.get(screen.id) ?? [] },
    };
  });

  const edges: MapEdgeModel[] = [];
  const seen = new Map<string, number>();
  for (const e of flow.edges) {
    const rule = rules.get(e.ruleId)!;
    let label = describeEvent(rule.event, w, n);
    if (e.elementId !== undefined) label += ` · ${n.element(e.elementId)}`;
    if (e.branch === 'else') label += ` · ${w.elseBranch}`;
    const base = `${e.ruleId}:${e.from}:${e.to}:${e.branch ?? ''}`;
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    edges.push({ id: k ? `${base}:${k}` : base, source: e.from, target: e.to, label, conditional: e.branch !== null || rule.condition !== undefined, ruleId: e.ruleId, actionPath: e.actionPath });
  }

  // Device rules from any screen start at a node of their own, left of the flow.
  if (edges.some((e) => e.source === ANY_NODE) && nodes.length > 0) {
    const minX = Math.min(...nodes.map((x) => x.x));
    const minY = Math.min(...nodes.map((x) => x.y));
    nodes.push({ id: ANY_NODE, kind: 'any', x: minX - STEP_X, y: minY + 200, saved: false, data: null });
  }
  return { nodes, edges, deviceBadges };
}

/**
 * Positions to save with the first move of a map whose screens the map placed
 * by itself: each unsaved screen is placed next to the one before it, so
 * saving one would make those after it jump.
 */
export function positionsToSave(participant: Participant, moved: string, to: { x: number; y: number }): { screenId: string; x: number; y: number }[] {
  const positions = mapPositions(participant, STEP_X);
  const out: { screenId: string; x: number; y: number }[] = [];
  for (const s of participant.screens) {
    if (s.id === moved) out.push({ screenId: s.id, x: Math.round(to.x), y: Math.round(to.y) });
    else if (!positions[s.id]!.saved) out.push({ screenId: s.id, x: positions[s.id]!.x, y: positions[s.id]!.y });
  }
  return out;
}
