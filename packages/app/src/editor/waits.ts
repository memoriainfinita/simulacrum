// SPDX-License-Identifier: GPL-3.0-or-later
// What a preview waits for, with the clock running (2026-12-28): read from the
// rules of the screen it shows (or of the popup over it), of its elements and
// of the device, and from what its conversations and notification hold. Only
// what someone has to do or send: a touch, typing, the operator's order or
// variable, a message from another device, a medium ending. Time is not
// waiting: the clock brings it. Shown under each preview in the editor, never
// on the real device.
import type { DeviceState, Element, Participant, Rule, Scene, TextSegment } from '@simulacrum/core';

export type Wait =
  | { kind: 'touch'; target: string; elementId: string | null }
  | { kind: 'typing'; script: string | null }
  | { kind: 'key'; combo: string }
  | { kind: 'command'; name: string }
  | { kind: 'variable'; name: string }
  | { kind: 'message'; name: string }
  | { kind: 'media' }
  | { kind: 'notification' };

const TOUCH = new Set(['tap', 'doubleTap', 'longPress', 'swipe', 'click', 'doubleClick', 'rightClick', 'wheel']);

const plain = (segments: readonly TextSegment[]): string =>
  segments
    .map((s) => ('text' in s ? s.text : ''))
    .join('')
    .trim();

/** What an element is called where the actor sees it. */
function elementLabel(e: Element): string {
  if (e.name) return e.name;
  if (e.type === 'button') return plain(e.label) || 'button';
  if (e.type === 'system') return plain(e.texts.title ?? []) || e.role;
  if (e.type === 'text') return plain(e.content) || 'text';
  return e.type;
}

function fromRule(rule: Rule, scene: Scene, element: Element | null): Wait | null {
  if (rule.actions.length === 0) return null;
  const ev = rule.event;
  if (TOUCH.has(ev.type)) return { kind: 'touch', target: element ? elementLabel(element) : '', elementId: element?.id ?? null };
  switch (ev.type) {
    case 'textSent':
      return { kind: 'typing', script: element?.type === 'field' ? element.script : null };
    case 'key':
      return { kind: 'key', combo: [...(ev.combo.ctrl ? ['Ctrl'] : []), ...(ev.combo.alt ? ['Alt'] : []), ...(ev.combo.shift ? ['Shift'] : []), ...(ev.combo.meta ? ['Meta'] : []), ev.combo.key].join('+') };
    case 'remoteCommand':
      return { kind: 'command', name: scene.commands.find((c) => c.id === ev.commandId)?.name ?? ev.commandId };
    case 'variableChanged':
      return { kind: 'variable', name: scene.variables.find((v) => v.id === ev.variableId)?.name ?? ev.variableId };
    case 'messageReceived':
      return { kind: 'message', name: scene.messages.find((m) => m.id === ev.messageId)?.name ?? ev.messageId };
    case 'mediaEnded':
      return { kind: 'media' };
    default:
      return null;
  }
}

/** The next item of each conversation on screen that someone has to bring. */
function fromConversation(e: Extract<Element, { type: 'conversation' }>, screenId: string, state: DeviceState, scene: Scene): Wait | null {
  const at = state.screenStates[screenId]?.conversations[e.id];
  const next = e.items[at?.revealed ?? 0];
  if (!next || at?.pending) return null;
  if (next.arrival.after === 'textSent') return { kind: 'typing', script: null };
  if (next.arrival.after === 'message') {
    const id = next.arrival.messageId;
    return { kind: 'message', name: scene.messages.find((m) => m.id === id)?.name ?? id };
  }
  return null;
}

const key = (w: Wait) => JSON.stringify(w);

export function waitsOf(participant: Participant, scene: Scene, state: DeviceState): Wait[] {
  const shown = state.popup ?? state.screen;
  const screen = participant.screens.find((s) => s.id === shown.id);
  const out: Wait[] = [];
  const add = (w: Wait | null) => {
    if (w && !out.some((x) => key(x) === key(w))) out.push(w);
  };
  if (state.notification) add({ kind: 'notification' });
  if (screen) {
    for (const r of screen.rules) add(fromRule(r, scene, null));
    for (const e of screen.elements) {
      for (const r of e.rules) add(fromRule(r, scene, e));
      if (e.type === 'conversation') add(fromConversation(e, screen.id, state, scene));
      // A field with its script: any key writes it, and sending it is a rule above or the conversation's.
      if (e.type === 'field' && e.script.trim() && !e.rules.some((r) => r.event.type === 'textSent')) add({ kind: 'typing', script: e.script });
    }
  }
  // The device's own rules, on any screen: only what the operator does. Its messages arrive when the other
  // device's actor acts, which that preview says; listing every one here would hide what this screen needs.
  for (const r of participant.rules) {
    const w = fromRule(r, scene, null);
    if (w?.kind === 'command' || w?.kind === 'variable') add(w);
  }
  // Typing named by its script says more than typing alone.
  if (out.some((w) => w.kind === 'typing' && w.script)) return out.filter((w) => w.kind !== 'typing' || w.script);
  return out;
}
