// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { conversationRules, importConversationText } from '../src/analysis/conversation.ts';
import { ANY_SCREEN, flowMap } from '../src/analysis/map.ts';
import { deriveTimeline } from '../src/analysis/timeline.ts';
import { marta, phone, S } from './helpers.ts';

describe('flow map', () => {
  it('draws arrows from navigation rules and badges for the rest', () => {
    const p = marta();
    const map = flowMap(p.scenes[0]!.participants[0]!);
    const edges = map.edges.map((e) => `${e.from}>${e.to}:${e.ruleId}`);
    expect(edges).toContain('s-call>s-chat:r-accept');
    expect(edges).toContain('s-call>s-lock:r-missed');
    // The missed-call notification is touched on whatever screen shows by then.
    expect(edges).toContain(`${ANY_SCREEN}>s-call:r-missed`);
    expect(edges).not.toContain('s-call>s-call:r-missed');
    // Device rule without "si está en X" leaves from "Cualquier pantalla".
    expect(edges).toContain(`${ANY_SCREEN}>s-call:r-ring`);
    // Device rule with "si está en X" leaves from X.
    expect(edges).toContain('s-call>s-lock:r-hangup');
    // r-ok only closes the popup: no arrow, so it shows as a badge.
    expect(map.badges.map((b) => b.ruleId).sort()).toEqual(['r-chat-ping', 'r-drain', 'r-ok', 'r-sent']);
    expect(map.unreachable).toEqual([]);
  });

  it('labels the else branch and finds unreachable screens', () => {
    const p = marta();
    const part = p.scenes[0]!.participants[0]!;
    part.screens[0]!.rules.push({
      id: 'cond',
      event: { type: 'tap' },
      actions: [{ type: 'if', condition: { type: 'compare', variableId: 'v-count', op: 'gt', value: 1 }, then: [{ type: 'goTo', screenId: 's-chat' }], else: [{ type: 'goTo', screenId: 's-call' }] }],
    });
    part.screens.push({ id: 's-orphan', name: 'Suelta', kind: 'normal', mode: 'build', elements: [], rules: [] });
    const map = flowMap(part);
    expect(map.edges.filter((e) => e.ruleId === 'cond').map((e) => [e.to, e.branch])).toEqual([
      ['s-chat', 'then'],
      ['s-call', 'else'],
    ]);
    expect(map.unreachable).toEqual(['s-orphan']);
  });
});

describe('timeline', () => {
  it('derives screens and sounds from time signals, ending in "until touch"', () => {
    const t = deriveTimeline(phone(), 'take-1', 60 * S);
    expect(t.screens).toEqual([
      { screenId: 's-lock', overlay: false, fromUs: 0, toUs: 3 * S },
      { screenId: 's-call', overlay: false, fromUs: 3 * S, toUs: 23 * S },
      { screenId: 's-lock', overlay: false, fromUs: 23 * S, toUs: null },
      { screenId: 's-battery', overlay: true, fromUs: 30 * S, toUs: null },
    ]);
    expect(t.sounds).toEqual([{ mediaId: 'm-ring', fromUs: 3 * S, toUs: 23 * S }]);
    expect(t.truncated).toBe(false);
  });

  it('stops at the horizon', () => {
    const t = deriveTimeline(phone(), 'take-1', 10 * S);
    expect(t.truncated).toBe(true);
    expect(t.screens.at(-1)).toEqual({ screenId: 's-call', overlay: false, fromUs: 3 * S, toUs: null });
  });
});

describe('conversation rules', () => {
  it('turns the leading timed items into time on screen', () => {
    const chat = marta().scenes[0]!.participants[0]!.screens[2]!;
    const rules = conversationRules(chat.elements[0]!);
    expect(rules.map((r) => r.trigger)).toEqual([
      { kind: 'screenTime', atUs: 1 * S },
      { kind: 'textSent' },
      { kind: 'message', messageId: 'msg-arrived' },
    ]);
  });

  it('imports "Name: text" lines', () => {
    let n = 0;
    const r = importConversationText('Marta: ¿Vienes?\nAna: Sí\n\nMarta: Vale: te espero', 2 * S, () => `i${++n}`);
    expect(r.contact).toBe('Marta');
    expect(r.items.map((i) => [i.from, i.text])).toEqual([
      ['contact', '¿Vienes?'],
      ['actor', 'Sí'],
      ['contact', 'Vale: te espero'],
    ]);
    expect(r.items.every((i) => i.arrival.after === 'previous')).toBe(true);
  });

  it('keeps the contact a conversation already has, whoever writes first', () => {
    let n = 0;
    const r = importConversationText('Ana: Llego tarde\nMarta: Te espero', 2 * S, () => `i${++n}`, 'Marta');
    expect(r.contact).toBe('Marta');
    expect(r.items.map((i) => i.from)).toEqual(['actor', 'contact']);
  });
});
