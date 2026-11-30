// SPDX-License-Identifier: GPL-3.0-or-later
// Helpers to walk rules, actions and conditions; shared by the integrity
// check, the analysis module and the engine.
import type { Action, Condition, Element, Participant, Rule, Screen, TextSegment } from './schema.ts';

export type RuleLevel = 'element' | 'screen' | 'device';

export interface RuleSite {
  rule: Rule;
  level: RuleLevel;
  screen?: Screen;
  element?: Element;
}

export function* rulesOf(participant: Participant): Generator<RuleSite> {
  for (const screen of participant.screens) {
    for (const element of screen.elements) {
      for (const rule of element.rules) yield { rule, level: 'element', screen, element };
    }
    for (const rule of screen.rules) yield { rule, level: 'screen', screen };
  }
  for (const rule of participant.rules) yield { rule, level: 'device' };
}

/**
 * Where an action is inside a rule's actions: its index, then for a nested
 * one the list it is in ('then', 'else', 'onTap') and its index there.
 * [1, 'else', 0] is the first action of "si no" of the rule's second action.
 */
export type ActionPath = (number | 'then' | 'else' | 'onTap')[];

export interface ActionSite {
  action: Action;
  branch: 'then' | 'else' | null;
  /** Inside a notification's "al tocarla": runs when it is touched, on whatever screen is showing. */
  onNotificationTap: boolean;
  path: ActionPath;
}

/** Every action, including the ones nested in conditionals and notification taps. */
export function* actionsOf(actions: readonly Action[], branch: 'then' | 'else' | null = null, onNotificationTap = false, base: ActionPath = []): Generator<ActionSite> {
  for (const [i, action] of actions.entries()) {
    const path = [...base, i];
    yield { action, branch, onNotificationTap, path };
    if (action.type === 'if') {
      yield* actionsOf(action.then, 'then', onNotificationTap, [...path, 'then']);
      yield* actionsOf(action.else, 'else', onNotificationTap, [...path, 'else']);
    } else if (action.type === 'notify') {
      yield* actionsOf(action.onTap, branch, true, [...path, 'onTap']);
    }
  }
}

export function* conditionsOf(condition: Condition | undefined): Generator<Condition> {
  if (!condition) return;
  yield condition;
  if (condition.type === 'all' || condition.type === 'any') {
    for (const c of condition.of) yield* conditionsOf(c);
  }
}

export function* segmentsOfElement(element: Element): Generator<TextSegment> {
  if (element.type === 'text') yield* element.content;
  if (element.type === 'button') yield* element.label;
  if (element.type === 'list') for (const item of element.items) yield* item;
  if (element.type === 'system') for (const t of Object.values(element.texts)) if (t) yield* t;
}
