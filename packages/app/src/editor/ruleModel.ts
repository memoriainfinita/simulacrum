// SPDX-License-Identifier: GPL-3.0-or-later
// The rules editor as plain data (boards AD and AU): which events and actions
// the pickers offer for a device and a place, what a new one starts as, where
// a rule may live, how nested action lists are read and replaced, and the
// texts with markers of a notification. Pure, so the tests read it without
// drawing anything.
import {
  eventFiresAt,
  eventOnDevice,
  rulesOf,
  systemVariableDefs,
  type RuleRef,
  type RuleSite,
  type Action,
  type ActionPath,
  type Condition,
  type Device,
  type Element,
  type Participant,
  type Project,
  type RuleEvent,
  type Scene,
  type Screen,
  type TextSegment,
  type VariableDef,
} from '@simulacrum/core';

export type EventType = RuleEvent['type'];
export type ActionType = Action['type'];

/** The flow being edited, for defaults and choices. */
export interface RuleContext {
  project: Project;
  scene: Scene;
  participant: Participant;
  device: Device;
}

/** Groups of board AD, in its order. */
export const EVENT_GROUPS: { id: string; types: EventType[] }[] = [
  { id: 'touch', types: ['tap', 'doubleTap', 'longPress', 'swipe', 'back'] },
  { id: 'pointer', types: ['click', 'doubleClick', 'rightClick', 'wheel', 'hoverEnter', 'hoverLeave', 'key'] },
  { id: 'input', types: ['textSent'] },
  { id: 'timeNetwork', types: ['sceneTime', 'screenTime', 'remoteCommand', 'messageReceived'] },
  { id: 'state', types: ['variableChanged', 'screenShown', 'mediaEnded', 'conversationEnded'] },
];

export const ACTION_GROUPS: { id: string; types: ActionType[] }[] = [
  { id: 'navigation', types: ['goTo', 'back', 'closePopup'] },
  { id: 'logic', types: ['setVariable', 'incrementVariable', 'if'] },
  { id: 'messages', types: ['sendMessage', 'notify'] },
  { id: 'device', types: ['playSound', 'playVideo', 'stopSound', 'vibrate', 'setTheme', 'setBrightness'] },
];

/**
 * Events that happen on something touched, clicked or typed into: the "Dónde"
 * step offers their elements. The rest also fire on an element, but nothing
 * about them belongs to one, so they go on the screen unless moved by hand.
 */
export const ON_ELEMENT: readonly EventType[] = ['tap', 'doubleTap', 'longPress', 'swipe', 'click', 'doubleClick', 'rightClick', 'wheel', 'hoverEnter', 'hoverLeave', 'textSent', 'conversationEnded'];

/** Where a rule lives: the device (no screen), a screen or one of its elements. */
export interface Place {
  screenId?: string;
  elementId?: string;
}

/** A rule of this flow by its id, where it lives and its reference for the edits. */
export function findRule(sceneId: string, participant: Participant, ruleId: string): { site: RuleSite; ref: RuleRef; place: Place } | null {
  for (const site of rulesOf(participant)) {
    if (site.rule.id !== ruleId) continue;
    const place: Place = {};
    if (site.screen) place.screenId = site.screen.id;
    if (site.element) place.elementId = site.element.id;
    return { site, place, ref: { kind: 'rule', sceneId, deviceId: participant.deviceId, ...place, ruleId } };
  }
  return null;
}

/** Every place of the flow where a rule with this event may live: the device, then each screen and its elements. */
export function placesInFlow(type: EventType, participant: Participant): Place[] {
  const out: Place[] = [];
  if (eventFiresAt(type, 'device', undefined)) out.push({});
  for (const s of participant.screens) {
    if (eventFiresAt(type, 'screen', undefined)) out.push({ screenId: s.id });
    for (const e of s.elements) if (eventFiresAt(type, 'element', e)) out.push({ screenId: s.id, elementId: e.id });
  }
  return out;
}

export const samePlace = (a: Place, b: Place): boolean => a.screenId === b.screenId && a.elementId === b.elementId;

export const levelOf =(place: Place): 'device' | 'screen' | 'element' => (place.elementId !== undefined ? 'element' : place.screenId !== undefined ? 'screen' : 'device');

export interface Choice<T extends string> {
  id: T;
  group: string;
  /** Why it cannot be picked now (nothing to point to). */
  disabled?: 'noCommands' | 'noMessages' | 'noVariables' | 'noNumbers' | 'noSounds' | 'noMedia' | 'noVideos' | 'noScreens';
}

const variablesOf = (scene: Scene): VariableDef[] => [...scene.variables, ...systemVariableDefs(scene.fiction)];
const elementsOf = (participant: Participant): Element[] => participant.screens.flatMap((s) => s.elements);

/** Messages this device receives, and the ones it sends. */
export const messagesTo = (scene: Scene, deviceId: string) => scene.messages.filter((m) => m.to === deviceId);
export const messagesFrom = (scene: Scene, deviceId: string) => scene.messages.filter((m) => m.from === deviceId);

/**
 * Events for a rule of this device at this place. `place` undefined: from a
 * screen's "+ Regla" or a connection, where the place is chosen after the
 * event, so an event counts if it fires on the screen or on any element of it.
 */
export function eventChoices(ctx: RuleContext, place: Place | { screen: Screen }): Choice<EventType>[] {
  const out: Choice<EventType>[] = [];
  for (const g of EVENT_GROUPS) {
    for (const type of g.types) {
      if (!eventOnDevice(type, ctx.device)) continue;
      if ('screen' in place) {
        // Text comes up from a field or a conversation: a screen without one never sends it.
        const onElement = place.screen.elements.some((e) => eventFiresAt(type, 'element', e));
        const fires = type === 'textSent' || type === 'conversationEnded' ? onElement : eventFiresAt(type, 'screen', undefined) || onElement;
        if (!fires) continue;
      } else {
        const element = place.elementId !== undefined ? ctx.participant.screens.find((s) => s.id === place.screenId)?.elements.find((e) => e.id === place.elementId) : undefined;
        if (!eventFiresAt(type, levelOf(place), element)) continue;
      }
      const choice: Choice<EventType> = { id: type, group: g.id };
      const missing = defaultEvent(type, ctx) === null ? missingFor(type) : undefined;
      if (missing) choice.disabled = missing;
      out.push(choice);
    }
  }
  return out;
}

function missingFor(type: EventType | ActionType): Choice<string>['disabled'] {
  switch (type) {
    case 'remoteCommand':
      return 'noCommands';
    case 'messageReceived':
    case 'sendMessage':
      return 'noMessages';
    case 'variableChanged':
    case 'setVariable':
      return 'noVariables';
    case 'incrementVariable':
      return 'noNumbers';
    case 'mediaEnded':
      return 'noMedia';
    case 'playSound':
      return 'noSounds';
    case 'playVideo':
      return 'noVideos';
    case 'goTo':
      return 'noScreens';
    default:
      return undefined;
  }
}

/** Places on a screen where an event fires: the screen itself, then each element that can take it. */
export function placesFor(type: EventType, screen: Screen): Place[] {
  const out: Place[] = [];
  if (eventFiresAt(type, 'screen', undefined)) out.push({ screenId: screen.id });
  if (ON_ELEMENT.includes(type)) for (const e of screen.elements) if (eventFiresAt(type, 'element', e)) out.push({ screenId: screen.id, elementId: e.id });
  return out;
}

/** What a new rule's event starts as; null when there is nothing for it to point to. */
export function defaultEvent(type: EventType, ctx: RuleContext): RuleEvent | null {
  switch (type) {
    case 'swipe':
      return { type, direction: 'up' };
    case 'wheel':
      return { type, direction: 'down' };
    case 'key':
      return { type, combo: { key: 'Enter', code: 'Enter', ctrl: false, alt: false, shift: false, meta: false } };
    case 'sceneTime':
      return { type, atUs: 0 };
    case 'screenTime':
      return { type, atUs: 3_000_000 };
    case 'remoteCommand': {
      const c = ctx.scene.commands[0];
      return c ? { type, commandId: c.id } : null;
    }
    case 'variableChanged': {
      const v = variablesOf(ctx.scene)[0];
      return v ? { type, variableId: v.id } : null;
    }
    case 'messageReceived': {
      const m = messagesTo(ctx.scene, ctx.participant.deviceId)[0];
      return m ? { type, messageId: m.id } : null;
    }
    case 'mediaEnded': {
      const m = ctx.project.media.find((x) => x.kind === 'sound' || x.kind === 'video');
      return m ? { type, mediaId: m.id } : null;
    }
    default:
      return { type } as RuleEvent;
  }
}

/** A value of the variable's type: its initial one. */
export const valueFor = (def: VariableDef): boolean | number | string => def.initial;

export function actionChoices(ctx: RuleContext): Choice<ActionType>[] {
  const out: Choice<ActionType>[] = [];
  for (const g of ACTION_GROUPS) {
    for (const type of g.types) {
      const choice: Choice<ActionType> = { id: type, group: g.id };
      if (defaultAction(type, ctx, null) === null) {
        const missing = missingFor(type);
        if (missing) choice.disabled = missing;
      }
      out.push(choice);
    }
  }
  return out;
}

/** What a new action starts as; `screenId`: the screen the rule is on, not offered as the destination. */
export function defaultAction(type: ActionType, ctx: RuleContext, screenId: string | null, app = ''): Action | null {
  const vars = variablesOf(ctx.scene);
  switch (type) {
    case 'goTo': {
      const s = ctx.participant.screens.find((x) => x.id !== screenId) ?? ctx.participant.screens[0];
      return s ? { type, screenId: s.id } : null;
    }
    case 'back':
    case 'closePopup':
      return { type };
    case 'setVariable': {
      const v = vars[0];
      return v ? { type, variableId: v.id, value: valueFor(v) } : null;
    }
    case 'incrementVariable': {
      const v = vars.find((x) => x.type === 'number');
      return v ? { type, variableId: v.id, by: 1 } : null;
    }
    case 'if':
      return { type, condition: defaultCondition(ctx), then: [], else: [] };
    case 'sendMessage': {
      const m = messagesFrom(ctx.scene, ctx.participant.deviceId)[0];
      return m ? { type, messageId: m.id } : null;
    }
    case 'notify':
      return { type, app, title: [], text: [], onTap: [] };
    case 'playSound': {
      const m = ctx.project.media.find((x) => x.kind === 'sound');
      return m ? { type, mediaId: m.id, loop: false } : null;
    }
    case 'playVideo': {
      const e = elementsOf(ctx.participant).find((x) => x.type === 'video');
      return e ? { type, elementId: e.id } : null;
    }
    case 'stopSound':
      return { type };
    case 'vibrate':
      return { type, patternUs: [200_000] };
    case 'setTheme':
      return { type, theme: 'dark' };
    case 'setBrightness':
      return { type, level: 0.5 };
  }
}

/** A comparison with the first variable, or "si está en" the first screen when the scene has none. */
export function defaultCondition(ctx: RuleContext): Condition {
  const v = variablesOf(ctx.scene)[0];
  if (v) return { type: 'compare', variableId: v.id, op: 'eq', value: valueFor(v) };
  return { type: 'onScreen', screenId: ctx.participant.screens[0]?.id ?? '' };
}

/** Comparisons a variable of this type allows: order only for numbers. */
export const opsFor = (def: VariableDef | undefined): Extract<Condition, { type: 'compare' }>['op'][] => (def?.type === 'number' ? ['eq', 'ne', 'lt', 'le', 'gt', 'ge'] : ['eq', 'ne']);

// ---------------------------------------------------------------- nested action lists

/** Path to a list of actions inside a rule: [] the rule's own, [2, 'then'] the "Entonces" of its third action. */
export type ListPath = ActionPath;

export function listAt(actions: readonly Action[], path: ListPath): readonly Action[] | undefined {
  let list: readonly Action[] = actions;
  for (let i = 0; i < path.length; i += 2) {
    const a = list[path[i] as number] as Record<string, unknown> | undefined;
    const next = a?.[path[i + 1] as string];
    if (!Array.isArray(next)) return undefined;
    list = next as Action[];
  }
  return list;
}

/** The rule's actions with the list at `path` replaced. */
export function replaceList(actions: readonly Action[], path: ListPath, list: readonly Action[]): Action[] {
  if (path.length === 0) return [...list];
  const [index, key, ...rest] = path as [number, 'then' | 'else' | 'onTap', ...ListPath];
  return actions.map((a, i) => {
    if (i !== index) return a;
    const inner = (a as Record<string, unknown>)[key] as Action[];
    return { ...a, [key]: replaceList(inner, rest, list) } as Action;
  });
}

/** The rule's actions with one action replaced. */
export function replaceAction(actions: readonly Action[], path: ActionPath, action: Action): Action[] {
  const listPath = path.slice(0, -1);
  const index = path.at(-1) as number;
  const list = listAt(actions, listPath) ?? [];
  return replaceList(actions, listPath, list.map((a, i) => (i === index ? action : a)));
}

/** Moves an item of a list by `by` places, clamped to the list. */
export function moved<T>(list: readonly T[], index: number, by: number): T[] {
  const to = Math.max(0, Math.min(list.length - 1, index + by));
  const out = [...list];
  const [x] = out.splice(index, 1);
  out.splice(to, 0, x!);
  return out;
}

// ---------------------------------------------------------------- texts with markers

export type MarkerId = Extract<TextSegment, { marker: string }>['marker'];

/** "{hora} · Marta": a marker or a variable between braces, the rest as it is. */
export function segmentsToText(segments: readonly TextSegment[], markerNames: Record<string, string>, variableName: (id: string) => string): string {
  return segments.map((s) => ('text' in s ? s.text : 'marker' in s ? `{${markerNames[s.marker] ?? s.marker}}` : `{${variableName(s.variable)}}`)).join('');
}

/** The reverse: a name between braces that is a marker or a variable becomes one; anything else stays text. */
export function textToSegments(text: string, markerNames: Record<string, string>, variables: readonly { id: string; name: string }[]): TextSegment[] {
  const markers = new Map(Object.entries(markerNames).map(([id, name]) => [name.toLocaleLowerCase(), id]));
  const vars = new Map(variables.map((v) => [v.name.toLocaleLowerCase(), v.id]));
  const out: TextSegment[] = [];
  const push = (t: string) => {
    if (t === '') return;
    const last = out.at(-1);
    if (last && 'text' in last) out[out.length - 1] = { text: last.text + t };
    else out.push({ text: t });
  };
  let rest = text;
  for (let m = /\{([^{}]+)\}/.exec(rest); m; m = /\{([^{}]+)\}/.exec(rest)) {
    push(rest.slice(0, m.index));
    const name = m[1]!.trim().toLocaleLowerCase();
    const marker = markers.get(name);
    const variable = vars.get(name);
    if (marker) out.push({ marker: marker as MarkerId });
    else if (variable) out.push({ variable });
    else push(m[0]);
    rest = rest.slice(m.index + m[0].length);
  }
  push(rest);
  return out;
}

// ---------------------------------------------------------------- numbers typed by hand

/** "00:30", "1:05.5", "45", "2.5" (seconds) to microseconds; null if it is not a time. */
export function parseClock(text: string): number | null {
  const m = /^\s*(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const minutes = m[1] ? Number(m[1]) : 0;
  const seconds = Number(m[2]!.replace(',', '.'));
  if (!Number.isFinite(seconds) || (m[1] && seconds >= 60)) return null;
  return Math.round((minutes * 60 + seconds) * 1e6);
}

/** "200, 100, 200" milliseconds of vibrating and pausing; null if a part is not a number. */
export function parsePattern(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter((x) => x !== '');
  if (parts.length === 0) return null;
  const ms = parts.map(Number);
  return ms.every((x) => Number.isFinite(x) && x >= 0) ? ms.map((x) => Math.round(x * 1000)) : null;
}

export const patternText = (us: readonly number[]): string => us.map((x) => String(Math.round(x / 1000))).join(', ');
