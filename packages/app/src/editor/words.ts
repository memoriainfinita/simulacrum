// SPDX-License-Identifier: GPL-3.0-or-later
// Rules and history steps read in words (boards AU, AD and AL). Pure: the
// texts come in, so the tests read them in one language whatever the browser.
import type { Action, Condition, EditLabel, Element, Participant, Project, Rule, RuleEvent, Scene, TextSegment } from '@simulacrum/core';
import { systemVariableDefs } from '@simulacrum/core';
import type { Texts } from '../i18n.ts';

/** Names of what rules point to, in one device's flow of one scene. */
export interface Names {
  screen(id: string): string;
  element(id: string): string;
  variable(id: string): string;
  message(id: string): string;
  command(id: string): string;
  media(id: string): string;
}

const plain = (segments: readonly TextSegment[], markers: Record<string, string>): string =>
  segments.map((s) => ('text' in s ? s.text : 'marker' in s ? `{${markers[s.marker] ?? s.marker}}` : '')).join('').trim();

/** What an element is called on the map: its name, or the words it shows. `markers`: their names in the interface's language. */
export function elementLabel(el: Element, markers: Record<string, string> = {}): string {
  if (el.name) return el.name;
  switch (el.type) {
    case 'button':
      return plain(el.label, markers);
    case 'text':
      return plain(el.content, markers);
    case 'field':
      return el.placeholder ?? '';
    case 'conversation':
      return el.contact;
    default:
      return '';
  }
}

/** How an element is called in lists: its name, or its type and what it shows, in the interface's language. */
export function elementName(el: Element, w: Pick<Texts, 'markers' | 'se'>): string {
  if (el.name) return el.name;
  const type = w.se.types[el.type] ?? el.type;
  const shows = elementLabel(el, w.markers);
  return shows ? `${type} · ${shows}` : type;
}

/** `systemNames`: battery, signal and wifi in the interface's language; `w`, to name by their type the elements that show no words. */
export function namesFor(project: Project, scene: Scene, participant: Participant, systemNames: Record<string, string> = {}, w?: Pick<Texts, 'markers' | 'se'>): Names {
  const by = <T extends { id: string }>(list: readonly T[], name: (x: T) => string) => {
    const m = new Map(list.map((x) => [x.id, name(x)]));
    return (id: string) => m.get(id) ?? id;
  };
  const elements = participant.screens.flatMap((s) => s.elements);
  return {
    screen: by(participant.screens, (s) => s.name),
    // In sentences (rules, arrows) the words it shows are enough; the type only when it shows none.
    element: by(elements, (e) => (w ? elementLabel(e, w.markers) || elementName(e, w) : elementLabel(e) || e.id)),
    variable: by([...scene.variables, ...systemVariableDefs(scene.fiction)], (v) => systemNames[v.id] ?? v.name),
    message: by(scene.messages, (m) => m.name),
    command: by(scene.commands, (c) => c.name),
    media: by(project.media, (m) => m.name),
  };
}

/** 00:30, 01:05.5 */
export function clockTime(us: number): string {
  const s = us / 1e6;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const ss = Number.isInteger(rest) ? String(rest).padStart(2, '0') : rest.toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${ss}`;
}

function combo(c: Extract<RuleEvent, { type: 'key' }>['combo']): string {
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Meta', c.key].filter(Boolean).join('+');
}

export function describeEvent(e: RuleEvent, w: Texts, n: Names): string {
  const word = w.events[e.type] ?? e.type;
  switch (e.type) {
    case 'swipe':
      return `${word} ${w.directions[e.direction]}`;
    case 'wheel':
      return `${word} ${w.directions[e.direction]}`;
    case 'key':
      return `${word} ${combo(e.combo)}`;
    case 'sceneTime':
      return clockTime(e.atUs);
    case 'screenTime':
      return `${clockTime(e.atUs)} ${word}`;
    case 'remoteCommand':
      return `${word} ${n.command(e.commandId)}`;
    case 'variableChanged':
      return `${word} ${n.variable(e.variableId)}`;
    case 'messageReceived':
      return `${word} ${n.message(e.messageId)}`;
    case 'mediaEnded':
      return `${word} ${n.media(e.mediaId)}`;
    default:
      return word;
  }
}

const value = (x: boolean | number | string, w: Texts): string => (typeof x === 'boolean' ? (x ? w.yes : w.no) : typeof x === 'string' ? `«${x}»` : String(x));

export function describeCondition(c: Condition, w: Texts, n: Names): string {
  switch (c.type) {
    case 'compare':
      return `${n.variable(c.variableId)} ${w.ops[c.op]} ${value(c.value, w)}`;
    case 'onScreen':
      return w.onScreen(n.screen(c.screenId));
    case 'all':
      return c.of.map((x) => describeCondition(x, w, n)).join(w.and);
    case 'any':
      return c.of.map((x) => describeCondition(x, w, n)).join(w.or);
  }
}

export function describeAction(a: Action, w: Texts, n: Names): string {
  const say = (x = '') => (w.actions[a.type] ?? (() => a.type))(x);
  switch (a.type) {
    case 'goTo':
      return say(n.screen(a.screenId));
    case 'setVariable':
      return `${say(n.variable(a.variableId))} ${w.ops.eq} ${value(a.value, w)}`;
    case 'incrementVariable':
      return `${say(n.variable(a.variableId))} ${a.by}`;
    case 'if':
      return say(describeCondition(a.condition, w, n));
    case 'sendMessage':
      return say(n.message(a.messageId));
    case 'notify':
      return say(a.app);
    case 'playSound':
      return say(n.media(a.mediaId));
    case 'playVideo':
      return say(n.element(a.elementId));
    case 'stopSound':
      return say(a.mediaId === undefined ? '' : n.media(a.mediaId));
    case 'setTheme':
      return say(w.themes[a.theme]);
    case 'setBrightness':
      return say(`${Math.round(a.level * 100)} %`);
    default:
      return say();
  }
}

/** A rule as board AU reads it: when, if, then (the branches of an "if" indented under it). */
export interface RuleWords {
  when: string;
  condition: string | null;
  actions: { text: string; depth: number }[];
}

export function describeRule(rule: Rule, w: Texts, n: Names, elementId?: string): RuleWords {
  const actions: RuleWords['actions'] = [];
  const walk = (list: readonly Action[], depth: number) => {
    for (const a of list) {
      actions.push({ text: describeAction(a, w, n), depth });
      if (a.type === 'if') {
        walk(a.then, depth + 1);
        if (a.else.length) {
          actions.push({ text: w.elseBranch, depth });
          walk(a.else, depth + 1);
        }
      }
      if (a.type === 'notify' && a.onTap.length) walk(a.onTap, depth + 1);
    }
  };
  walk(rule.actions, 0);
  const event = describeEvent(rule.event, w, n);
  return {
    when: elementId === undefined ? event : `${event} · ${n.element(elementId)}`,
    condition: rule.condition ? describeCondition(rule.condition, w, n) : null,
    actions,
  };
}

/** A step of the history in words, from the label the core gives it. */
export function describeStep(label: EditLabel, w: Texts): string {
  const p = label.params;
  const kind = w.kinds[String(p['kind'])] ?? String(p['kind'] ?? '');
  const name = String(p['name'] ?? '');
  switch (label.code) {
    case 'rename':
      return w.stepRename(name);
    case 'moveMap':
      return w.stepMoveMap(name);
    case 'start':
      return w.stepStart(name);
    case 'create':
      return w.stepCreate(kind, name);
    case 'update':
      return w.stepUpdate(kind, name);
    case 'move':
      return w.stepMove(kind, name);
    case 'duplicate':
      return w.stepDuplicate(kind, name);
    case 'remove':
      return w.stepRemove(kind, name);
    case 'trash':
      return w.stepTrash(kind, name);
    case 'addMedia':
      return w.stepAddMedia(Number(p['count']), String(p['names'] ?? ''));
    case 'replaceMedia':
      return w.stepReplaceMedia(name);
    case 'variableType':
      return w.stepVariableType(name);
    case 'addOption':
      return w.stepAddOption(name);
    case 'renameOption':
      return w.stepRenameOption(name);
    case 'removeOption':
      return w.stepRemoveOption(name);
    case 'systemInitial':
      return w.stepSystemInitial(w.systemNames[String(p['id'])] ?? String(p['id']));
    case 'connect':
      return w.stepConnect(String(p['from'] ?? ''), String(p['to'] ?? ''));
    case 'moveRule':
      return w.stepMoveRule;
    case 'removeAction':
      return w.stepRemoveAction(w.actionNames[String(p['type'])] ?? String(p['type'] ?? ''));
    case 'addAction':
      return `${w.addAction.replace('+ ', '')}: ${w.actionNames[String(p['type'])] ?? String(p['type'] ?? '')}`;
    case 'ruleEvent':
      return w.stepRuleEvent;
    case 'ruleCondition':
      return w.stepRuleCondition;
    case 'ruleActions':
      return w.stepRuleActions;
    case 'restore':
      return w.se.steps['restore']!(String(p['names'] ?? ''));
    case 'addRule':
      return w.stepAddRule(w.eventNames[String(p['event'])] ?? String(p['event'] ?? ''));
    case 'addSignal':
      return w.stepAddSignal(String(p['at'] ?? ''));
    default: {
      const say = w.se.steps[label.code];
      return say ? say(name) : w.stepOther;
    }
  }
}
