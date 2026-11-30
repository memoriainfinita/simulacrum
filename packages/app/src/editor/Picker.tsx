// SPDX-License-Identifier: GPL-3.0-or-later
// A list to choose one thing from, with a search field and groups (board AD):
// events, actions and the "Dónde" of a new rule. A dialog in the middle on a
// computer and a sheet from the bottom on a phone. The arrows move through
// what can be chosen, Enter takes it, Escape closes; what cannot be chosen
// says why.
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.ts';

export interface PickerItem {
  id: string;
  label: string;
  group?: string;
  /** Why it cannot be chosen now. */
  unavailable?: string;
  hint?: string;
}

let pickers = 0;

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

export function Picker({ title, items, onPick, onClose, search = true }: { title: string; items: PickerItem[]; onPick: (id: string) => void; onClose: () => void; search?: boolean }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const uid = useMemo(() => `sim-picker-${++pickers}`, []);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const shown = useMemo(() => {
    const q = fold(query.trim());
    return q === '' ? items : items.filter((x) => fold(x.label).includes(q) || (x.group !== undefined && fold(x.group).includes(q)));
  }, [items, query]);
  const choosable = shown.filter((x) => !x.unavailable);
  const current = choosable.find((x) => x.id === active) ?? choosable[0];

  // The focus goes back where it was when the list closes, unless what was chosen already moved it.
  // Escape closes it wherever the focus is: a drag on the map may leave it outside.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (input.current ?? list.current)?.focus();
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('keydown', escape, true);
      const now = document.activeElement;
      if (!now || now === document.body || dialog.current?.contains(now)) before?.focus?.();
    };
  }, []);
  useLayoutEffect(() => {
    if (current) document.getElementById(`${uid}-${current.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [current?.id]);

  const step = (by: number) => {
    if (choosable.length === 0) return;
    const i = current ? choosable.indexOf(current) : -1;
    setActive(choosable[(i + by + choosable.length) % choosable.length]!.id);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Home' || e.key === 'End') {
      if (search && e.target === input.current) return;
      e.preventDefault();
      setActive((e.key === 'Home' ? choosable[0] : choosable.at(-1))?.id ?? null);
    } else if (e.key === 'Enter') {
      if ((e.target as HTMLElement).tagName === 'BUTTON') return;
      e.preventDefault();
      if (current) onPick(current.id);
    } else if (e.key === 'Tab') {
      // A modal list: the focus goes round inside it.
      const box = e.currentTarget as HTMLElement;
      const stops = [...box.querySelectorAll<HTMLElement>('input, [role="listbox"][tabindex="0"], button')];
      const i = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  let lastGroup: string | undefined;
  // In the body: a panel with containment (the map) would hold a fixed box inside it.
  return createPortal(
    <div class="sim-picker-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`} class="sim-picker" onKeyDown={onKey}>
        <h2 id={`${uid}-title`} class="sim-inspector-heading">
          {title}
        </h2>
        {search && (
          <input
            ref={input}
            type="search"
            class="sim-input"
            role="combobox"
            list={undefined}
            aria-label={t.search}
            aria-expanded="true"
            aria-controls={`${uid}-list`}
            aria-autocomplete="list"
            aria-activedescendant={current ? `${uid}-${current.id}` : undefined}
            placeholder={t.search}
            value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
        )}
        <ul
          ref={list}
          id={`${uid}-list`}
          role="listbox"
          aria-label={title}
          tabIndex={search ? -1 : 0}
          aria-activedescendant={!search && current ? `${uid}-${current.id}` : undefined}
          class="sim-picker-list"
        >
          {shown.length === 0 && <li class="sim-hint">{t.noMatch}</li>}
          {shown.flatMap((x) => {
            const out = [];
            if (x.group !== undefined && x.group !== lastGroup) {
              out.push(
                <li key={`g-${x.group}`} role="presentation" class="sim-picker-group">
                  {x.group}
                </li>,
              );
            }
            lastGroup = x.group;
            out.push(
              <li
                key={x.id}
                id={`${uid}-${x.id}`}
                role="option"
                aria-selected={current?.id === x.id}
                aria-disabled={x.unavailable ? 'true' : undefined}
                data-id={x.id}
                class="sim-picker-option"
                onPointerMove={() => !x.unavailable && setActive(x.id)}
                onClick={() => !x.unavailable && onPick(x.id)}
              >
                <span>{x.label}</span>
                {(x.unavailable ?? x.hint) && <span class="sim-hint">{x.unavailable ?? x.hint}</span>}
              </li>,
            );
            return out;
          })}
        </ul>
        <div class="sim-inspector-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.close}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
