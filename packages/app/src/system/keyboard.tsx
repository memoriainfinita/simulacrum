// SPDX-License-Identifier: GPL-3.0-or-later
// The pack's keyboard: its part `key` is the template of one key; the runtime
// lays out the rows of the locale's layout and fills each key's label.
import type { ComponentChild } from 'preact';
import type { Component } from '@simulacrum/core';
import { PartView, type PartContext } from './part.tsx';

/** Key rows by layout. Labels are what is drawn; `wide` keys take more room. */
export interface KeyDef {
  label: string;
  /** What it types; absent for keys that do not type (shift, layout). */
  value?: string;
  /** Accessible name, in the fiction's language, when the label is a symbol. */
  name?: string;
  grow?: number;
}

const row = (s: string): KeyDef[] => [...s].map((c) => ({ label: c, value: c }));

const tail = (n: { shift: string; del: string; layout: string; space: string; enter: string }): [KeyDef[], KeyDef[]] => [
  [{ label: '⇧', name: n.shift, grow: 1.5 }],
  [{ label: '123', name: n.layout, grow: 1.5 }, { label: ',', value: ',' }, { label: ' ', value: ' ', name: n.space, grow: 5 }, { label: '.', value: '.' }, { label: '↵', value: '\n', name: n.enter, grow: 1.5 }],
];

function layout(rows: string[], n: { shift: string; del: string; layout: string; space: string; enter: string }): KeyDef[][] {
  const [shift, bottom] = tail(n);
  return [row(rows[0]!), row(rows[1]!), [...shift, ...row(rows[2]!), { label: '⌫', value: '\b', name: n.del, grow: 1.5 }], bottom];
}

export const LAYOUTS: Record<string, KeyDef[][]> = {
  es: layout(['qwertyuiop', 'asdfghjklñ', 'zxcvbnm'], { shift: 'mayúsculas', del: 'borrar', layout: 'números', space: 'espacio', enter: 'intro' }),
  en: layout(['qwertyuiop', 'asdfghjkl', 'zxcvbnm'], { shift: 'shift', del: 'delete', layout: 'numbers', space: 'space', enter: 'return' }),
};

export function layoutFor(locale: string): KeyDef[][] {
  return LAYOUTS[locale.split('-')[0]!.toLowerCase()] ?? LAYOUTS['en']!;
}

/** Index "row:col" of the pressed key, if any. */
export function KeyboardView({ component, ctx, locale, pressed }: { component: Component; ctx: PartContext; locale: string; pressed?: string | null }) {
  const rows = layoutFor(locale);
  const plain: PartContext = { ...ctx, replace: {} };
  const keys = (template: Parameters<NonNullable<PartContext['replace']>[string] & {}>[0]): ComponentChild =>
    rows.map((keysInRow, r) => (
      <div key={r} style={{ display: 'flex', flexDirection: 'row', gap: '6px' }}>
        {keysInRow.map((k, c) => {
          const id = `${r}:${c}`;
          const t = { ...template, style: { ...template.style, grow: k.grow ?? 1 } };
          // display: contents keeps the pack's layout; input finds the key from data-key.
          return (
            <div key={id} data-key={id} data-value={k.value} role="button" aria-label={k.name ?? k.label} style={{ display: 'contents' }}>
              <PartView part={t} ctx={{ ...plain, slots: { ...ctx.slots, key: k.label }, states: pressed === id ? new Set([...ctx.states, 'pressed']) : ctx.states }} />
            </div>
          );
        })}
      </div>
    ));
  return <PartView part={component.root} ctx={{ ...ctx, replace: { key: keys } }} />;
}
