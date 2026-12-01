// SPDX-License-Identifier: GPL-3.0-or-later
// Rules generated from a Conversation's list, for the read-only group
// "De Conversación" in the rules panel. The engine follows the same list.
import type { Element } from '../model/schema.ts';

export type ConversationTrigger =
  /** Leading chain of timed items: time on screen from the first entry. */
  | { kind: 'screenTime'; atUs: number }
  | { kind: 'afterPrevious'; delayUs: number }
  | { kind: 'message'; messageId: string }
  | { kind: 'sceneTime'; atUs: number }
  | { kind: 'textSent' };

export interface ConversationRule {
  id: string;
  elementId: string;
  itemId: string;
  trigger: ConversationTrigger;
  typingUs: number;
}

export function conversationRules(element: Element): ConversationRule[] {
  if (element.type !== 'conversation') return [];
  const out: ConversationRule[] = [];
  let cumulative: number | null = 0;
  for (const item of element.items) {
    let trigger: ConversationTrigger;
    const a = item.arrival;
    if (a.after === 'previous') {
      if (cumulative !== null) {
        cumulative += a.delayUs;
        trigger = { kind: 'screenTime', atUs: cumulative };
      } else trigger = { kind: 'afterPrevious', delayUs: a.delayUs };
    } else {
      cumulative = null;
      trigger =
        a.after === 'message' ? { kind: 'message', messageId: a.messageId } : a.after === 'sceneTime' ? { kind: 'sceneTime', atUs: a.atUs } : { kind: 'textSent' };
    }
    out.push({ id: `conversation:${element.id}:${item.id}`, elementId: element.id, itemId: item.id, trigger, typingUs: item.typingUs });
  }
  return out;
}

/**
 * "Importar texto": one line per message, "Name: text". The first name is the
 * contact and any other is the actor, unless the conversation already has a
 * contact; arrivals are "after the previous one".
 */
export function importConversationText(text: string, delayUs: number, nextId: () => string, knownContact = ''): { contact: string; items: Extract<Element, { type: 'conversation' }>['items'] } {
  let contact = knownContact.trim();
  const items: Extract<Element, { type: 'conversation' }>['items'] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, name, body] = m as unknown as [string, string, string];
    if (contact === '') contact = name;
    const from = name === contact ? 'contact' : 'actor';
    items.push({
      id: nextId(),
      from,
      text: body,
      arrival: { after: 'previous', delayUs },
      typingUs: 0,
    });
  }
  return { contact, items };
}
