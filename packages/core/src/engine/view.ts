// SPDX-License-Identifier: GPL-3.0-or-later
// What the runtime draws, read from the state at a given instant. Pure
// functions: the runtime calls them every frame with the clock it is given.
import type { Condition, Element, TextSegment } from '../model/schema.ts';
import { directionOf, fictionInstant, formatDuration, formatFictionDate, formatFictionTime, formatNumber } from '../clock/fiction.ts';
import { inSlate, sceneTimeAt } from '../clock/sceneClock.ts';
import type { EngineContext } from './context.ts';
import type { DeviceState, Effect } from './types.ts';
import { typedText } from './typing.ts';

export interface FrameView {
  sceneUs: number;
  /** Between "Iniciar" and 00:00, common to the whole scene. */
  preRoll: boolean;
  /** In the pre-roll on a device that draws the slate; the others show their idle screen. Never part of the clean video. */
  slate: boolean;
  screenId: string;
  screenTimeUs: number;
  popupId: string | null;
  popupTimeUs: number | null;
  direction: 'ltr' | 'rtl';
  locale: string;
  fiction: { instantMs: number; time: string; date: string };
  notification: { app: string; title: string; text: string; iconMediaId?: string } | null;
  theme: 'light' | 'dark' | null;
  brightness: number;
  pointer: { x: number; y: number } | null;
  hover: string | null;
  focus: string | null;
}

export function frameView(ctx: EngineContext, s: DeviceState, centralUs: number): FrameView {
  const sceneUs = sceneTimeAt(s.clock, centralUs);
  const instantMs = fictionInstant(ctx.scene.fiction, sceneUs);
  const n = s.notification;
  const preRoll = s.mode !== 'preview' && inSlate(s.clock, centralUs, ctx.preRollUs);
  return {
    sceneUs,
    preRoll,
    slate: preRoll && ctx.showsSlate,
    screenId: s.screen.id,
    screenTimeUs: Math.max(0, sceneUs - s.screen.enteredAtUs),
    popupId: s.popup?.id ?? null,
    popupTimeUs: s.popup ? Math.max(0, sceneUs - s.popup.enteredAtUs) : null,
    direction: directionOf(ctx.locale),
    locale: ctx.locale,
    fiction: { instantMs, time: formatFictionTime(instantMs, ctx.locale), date: formatFictionDate(instantMs, ctx.locale) },
    notification: n
      ? {
          app: n.action.app,
          title: renderText(ctx, s, n.action.title, centralUs),
          text: renderText(ctx, s, n.action.text, centralUs),
          ...(n.action.iconMediaId !== undefined ? { iconMediaId: n.action.iconMediaId } : {}),
        }
      : null,
    theme: s.theme,
    brightness: s.brightness,
    pointer: s.pointer,
    hover: s.hover,
    focus: s.focus,
  };
}

/**
 * Text with markers, formatted with the fiction's locale (digits included).
 * `screenId` is the screen the text is on: in a popup, {tiempo en pantalla}
 * counts from the popup's entry, not from the screen below.
 */
export function renderText(ctx: EngineContext, s: DeviceState, segments: readonly TextSegment[], centralUs: number, screenId?: string): string {
  const sceneUs = sceneTimeAt(s.clock, centralUs);
  const enteredAtUs = s.popup && s.popup.id === screenId ? s.popup.enteredAtUs : s.screen.enteredAtUs;
  let out = '';
  for (const seg of segments) {
    if ('text' in seg) out += seg.text;
    else if ('variable' in seg) {
      const value = s.vars.values[seg.variable];
      out += typeof value === 'number' ? formatNumber(value, ctx.locale) : value === undefined ? '' : String(value);
    } else {
      switch (seg.marker) {
        case 'time':
          out += formatFictionTime(fictionInstant(ctx.scene.fiction, sceneUs), ctx.locale);
          break;
        case 'date':
          out += formatFictionDate(fictionInstant(ctx.scene.fiction, sceneUs), ctx.locale);
          break;
        case 'battery': {
          const b = s.vars.values['system:battery'];
          out += typeof b === 'number' ? formatNumber(b, ctx.locale) : '';
          break;
        }
        case 'screenTime':
          out += formatDuration(sceneUs - enteredAtUs, ctx.locale);
          break;
        case 'sceneTime':
          out += formatDuration(sceneUs, ctx.locale);
          break;
      }
    }
  }
  return out;
}

export function isVisible(s: DeviceState, element: Element): boolean {
  return element.visibleWhen === undefined || testCondition(s, element.visibleWhen);
}

export function testCondition(s: DeviceState, condition: Condition): boolean {
  switch (condition.type) {
    case 'all':
      return condition.of.every((c) => testCondition(s, c));
    case 'any':
      return condition.of.some((c) => testCondition(s, c));
    case 'onScreen':
      return s.screen.id === condition.screenId || s.popup?.id === condition.screenId;
    case 'compare': {
      const a = s.vars.values[condition.variableId];
      const b = condition.value;
      if (a === undefined) return false;
      if (condition.op === 'eq') return a === b;
      if (condition.op === 'ne') return a !== b;
      if (typeof a !== 'number' || typeof b !== 'number') return false;
      return condition.op === 'lt' ? a < b : condition.op === 'le' ? a <= b : condition.op === 'gt' ? a > b : a >= b;
    }
  }
}

/** Text typed so far in a field or in a conversation's composer. */
export function fieldText(ctx: EngineContext, s: DeviceState, elementId: string): string {
  const found = ctx.elements.get(elementId);
  if (!found) return '';
  const st = s.screenStates[found.screen.id];
  if (!ctx.device.simulation.scripted) return st?.free?.[elementId] ?? '';
  const steps = st?.typed[elementId] ?? 0;
  const el = found.element;
  let script = '';
  if (el.type === 'field') script = el.script;
  else if (el.type === 'conversation') {
    const next = el.items[st?.conversations[elementId]?.revealed ?? 0];
    if (next && next.from === 'actor' && next.arrival.after === 'textSent') script = next.text;
  }
  return typedText(script, ctx.device.simulation.scriptedTyping, ctx.locale, steps);
}

export interface ConversationView {
  items: { id: string; from: 'contact' | 'actor'; text: string; read: boolean }[];
  typing: boolean;
  scroll: number;
}

export function conversationView(ctx: EngineContext, s: DeviceState, elementId: string, centralUs: number): ConversationView | null {
  const found = ctx.elements.get(elementId);
  if (!found || found.element.type !== 'conversation') return null;
  const st = s.screenStates[found.screen.id];
  const conv = st?.conversations[elementId];
  const sceneUs = sceneTimeAt(s.clock, centralUs);
  const pending = conv?.pending;
  const readWhen = found.element.readWhen;
  const shown = found.element.items.slice(0, conv?.revealed ?? 0);
  return {
    items: shown.map((i, n) => ({ id: i.id, from: i.from, text: i.text, read: i.from === 'actor' && readNow(readWhen, shown, n) })),
    typing: pending !== null && pending !== undefined && sceneUs >= pending.typingFromUs && sceneUs < pending.atUs,
    scroll: st?.scroll[elementId] ?? 0,
  };
}

/**
 * Effects that put the output where the state is: sounds and videos from their
 * position, theme, brightness and the notification. The runtime applies them
 * after resuming from a snapshot or jumping to an instant, instead of the
 * effects that led there.
 */
export function presentation(s: DeviceState, centralUs: number): Effect[] {
  const sceneUs = sceneTimeAt(s.clock, centralUs);
  const out: Effect[] = [];
  if (s.theme !== null) out.push({ type: 'theme', theme: s.theme });
  if (s.brightness !== 1) out.push({ type: 'brightness', level: s.brightness });
  for (const x of s.sounds) out.push({ type: 'playSound', key: x.key, mediaId: x.mediaId, offsetUs: Math.max(0, sceneUs - x.startedAtUs), loop: x.loop });
  for (const v of s.videos) out.push({ type: 'playVideo', elementId: v.elementId, mediaId: v.mediaId, offsetUs: Math.max(0, sceneUs - v.startedAtUs), loop: v.loop });
  if (s.notification) out.push({ type: 'notify', atUs: s.notification.shownAtUs });
  return out;
}

/** Playback position of sounds and videos, for drawing and for resuming. */
export function mediaPositions(s: DeviceState, centralUs: number) {
  const sceneUs = sceneTimeAt(s.clock, centralUs);
  return {
    sounds: s.sounds.map((x) => ({ key: x.key, mediaId: x.mediaId, offsetUs: sceneUs - x.startedAtUs, loop: x.loop })),
    videos: s.videos.map((v) => ({ elementId: v.elementId, mediaId: v.mediaId, offsetUs: sceneUs - v.startedAtUs, loop: v.loop })),
  };
}

/** Whether the actor's item at `index` shows as read, by the conversation's rule. */
function readNow(readWhen: 'never' | 'sent' | 'reply', shown: readonly { from: 'contact' | 'actor' }[], index: number): boolean {
  if (readWhen === 'never') return false;
  if (readWhen === 'sent') return true;
  return shown.slice(index + 1).some((i) => i.from === 'contact');
}
