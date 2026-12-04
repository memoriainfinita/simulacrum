// SPDX-License-Identifier: GPL-3.0-or-later
// A component of a pack in the Inspector (board V): its data (device types,
// how it appears), the tree of its parts (add, remove, reorder, nest, by keys
// or by dragging), and the part picked, in the state the panel shows: what it
// shows and each of its style values, with what that state changes over rest
// marked and taken back. A built-in pack is shown as it is, with the way back
// to the pack, where it is duplicated to edit.
import type { ComponentChild } from 'preact';
import { useRef, useState } from 'preact/hooks';
import {
  addPart,
  IconSchema,
  movePart,
  removePart,
  setComponentFields,
  setPartContent,
  setPartStyle,
  SlotSchema,
  type Component,
  type Device,
  type EditLabel,
  type EditResult,
  type Part,
  type PartState,
  type PartStyle,
  type SystemPack,
} from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { Select, TextInput } from './RuleInspector.tsx';
import { statesOf, type PackEntry } from './systemModel.ts';
import { componentLabel, typesText } from './SystemPanel.tsx';

const TYPES: Device['type'][] = ['phone', 'tablet', 'pc', 'monitor'];
const FROM = ['top', 'bottom', 'left', 'right', 'fade'] as const;
const KINDS: Part['kind'][] = ['box', 'text', 'icon', 'image'];
/** The icon select's value for `{ slot: 'cursor' }`. */
const CURSOR_SLOT = 'cursor';
type Key = keyof PartStyle;

/** A part in the tree: how deep, the box that holds it and where. */
interface Row {
  part: Part;
  depth: number;
  parent: Part | null;
  index: number;
}

export function flatParts(root: Part): Row[] {
  const out: Row[] = [];
  const walk = (part: Part, depth: number, parent: Part | null, index: number) => {
    out.push({ part, depth, parent, index });
    part.children?.forEach((c, i) => walk(c, depth + 1, part, i));
  };
  walk(root, 0, null, 0);
  return out;
}

const inside = (part: Part, id: string): boolean => part.id === id || (part.children ?? []).some((c) => inside(c, id));

export function ComponentInspector({ ctx, entry, componentId, partId, state: asked }: { ctx: EditorContext; entry: PackEntry; componentId: string; partId: string | null; state: PartState }) {
  const { store } = ctx;
  const component = entry.pack.components.find((c) => c.id === componentId);
  if (!component) return null;
  const state: PartState = statesOf(component).includes(asked) ? asked : 'rest';
  const ro = !entry.editable || store.readOnly.value;
  const systemId = entry.ref?.id ?? '';
  const r = component.id;
  const role = component.role;
  const label = (code: string): EditLabel => ({ code, params: { kind: 'system', id: systemId, name: entry.name, role, componentId: r } });
  const apply = (result: EditResult, code: string, gesture?: string) => store.apply(result, gesture, label(code));
  const project = () => store.project.peek();
  const rows = flatParts(component.root);
  const picked = rows.find((x) => x.part.id === partId) ?? null;
  const pick = (id: string | null) => {
    const s = store.selection.peek();
    if (s?.kind !== 'system') return;
    if (id) store.select({ ...s, partId: id });
    else {
      const { partId: _, ...rest } = s;
      store.select(rest);
    }
  };

  const add = (kind: Part['kind']) => {
    const id = store.ids.next();
    const part: Part =
      kind === 'box' ? { id, kind } : kind === 'text' ? { id, kind, text: t.sy.newText } : kind === 'icon' ? { id, kind, icon: 'bell' } : { id, kind, image: { slot: 'icon' } };
    // Into the part picked when it is a box, else after it, in its box.
    const into = !picked || picked.part.kind === 'box' ? (picked?.part ?? component.root) : picked.parent!;
    const index = !picked || picked.part.kind === 'box' ? undefined : picked.index + 1;
    if (apply(addPart(project(), systemId, r, into.id, part, index), 'addPart')) pick(id);
  };
  const remove = (row: Row) => {
    if (!row.parent) return;
    const next = row.parent.children![row.index + 1] ?? row.parent.children![row.index - 1] ?? row.parent;
    if (apply(removePart(project(), systemId, r, row.part.id), 'removePart')) pick(next.id);
  };
  const move = (id: string, parentId: string, index: number) => apply(movePart(project(), systemId, r, id, parentId, index), 'movePart');

  return (
    <div class="sim-system-inspector sim-component-inspector" data-component={role} data-component-id={r}>
      <h2 class="sim-inspector-title">{componentLabel(entry.pack, component)}</h2>
      <p class="sim-system-facts">
        <button type="button" class="sim-link" onClick={() => store.select({ kind: 'system', id: entry.key })}>
          {t.sy.toPack(entry.name)}
        </button>
        {!entry.editable && <span> · {t.sy.builtinHint}</span>}
      </p>
      <fieldset class="sim-plain" disabled={ro}>
        <ComponentData component={component} ro={ro} set={(fields) => apply(setComponentFields(project(), systemId, r, fields), 'componentData')} />

        <h3 class="sim-system-section">{t.sy.parts}</h3>
        <PartsTree rows={rows} pickedId={picked?.part.id ?? null} ro={ro} pick={pick} remove={remove} move={move} />
        {!ro && (
          <div class="sim-row sim-wrap" role="group" aria-label={t.sy.addPart}>
            {KINDS.map((k) => (
              <button key={k} type="button" class="sim-button" onClick={() => add(k)}>
                + {t.sy.kinds[k]}
              </button>
            ))}
            {picked?.parent && (
              <button type="button" class="sim-button" onClick={() => remove(picked)}>
                {t.sy.removePart}
              </button>
            )}
          </div>
        )}

        {picked && (
          <PartFields
            key={`${picked.part.id}:${state}`}
            pack={entry.pack}
            part={picked.part}
            state={state}
            ro={ro}
            content={(fields) => apply(setPartContent(project(), systemId, r, picked.part.id, fields), 'partContent')}
            style={(key, value, gesture) => apply(setPartStyle(project(), systemId, r, picked.part.id, state, key, value as never), 'partStyle', gesture)}
          />
        )}
      </fieldset>
    </div>
  );
}

function ComponentData({ component, ro, set }: { component: Component; ro: boolean; set: (fields: { deviceTypes?: Component['deviceTypes']; enter?: Component['enter'] | undefined }) => boolean }) {
  const enter = component.enter;
  if (ro) {
    return (
      <dl class="sim-system-data">
        <dt>{t.sy.forTypes}</dt>
        <dd>{typesText(component.deviceTypes)}</dd>
        <dt>{t.sy.enter}</dt>
        <dd>{enter ? `${t.sy.from[enter.from]} · ${Math.round(enter.durationUs / 1000)} ms` : t.sy.noEnter}</dd>
      </dl>
    );
  }
  return (
    <>
      <fieldset class="sim-field">
        <legend>{t.sy.forTypes}</legend>
        <div class="sim-chips">
          {TYPES.map((d) => {
            const on = component.deviceTypes.includes(d);
            return (
              <button
                key={d}
                type="button"
                class="sim-chip"
                aria-pressed={on}
                disabled={on && component.deviceTypes.length === 1}
                onClick={() => set({ deviceTypes: on ? component.deviceTypes.filter((x) => x !== d) : TYPES.filter((x) => x === d || component.deviceTypes.includes(x)) })}
              >
                {t.sc.types[d]}
              </button>
            );
          })}
        </div>
      </fieldset>
      <Select
        label={t.sy.enter}
        value={enter?.from ?? ''}
        options={[['', t.sy.noEnter], ...FROM.map((f) => [f, t.sy.from[f]] as const)]}
        onChange={(f) => set({ enter: f === '' ? undefined : { from: f as (typeof FROM)[number], durationUs: enter?.durationUs ?? 200_000 } })}
      />
      {enter && (
        <TextInput
          label={t.durationMs}
          mono
          value={String(Math.round(enter.durationUs / 1000))}
          commit={(text) => {
            const ms = Number(text);
            if (text.trim() === '' || !Number.isFinite(ms) || ms < 0) return false;
            return set({ enter: { ...enter, durationUs: Math.round(ms * 1000) } });
          }}
        />
      )}
    </>
  );
}

/** What a part is and shows, in a line of the tree. */
function partLabel(part: Part): string {
  const kind = t.sy.kinds[part.kind];
  if (part.kind === 'text' && part.text !== undefined) return `${kind} · ${typeof part.text === 'string' ? part.text : t.sy.slots[part.text.slot]}`;
  if (part.kind === 'icon' && part.icon) return `${kind} · ${t.sy.icons[typeof part.icon === 'object' ? 'cursor' : part.icon]}`;
  if (part.kind === 'image' && part.image) return `${kind} · ${typeof part.image === 'string' ? part.image : t.sy.slots.icon}`;
  if (part.kind === 'box' && part.children?.length) return `${kind} · ${t.sy.inside(part.children.length)}`;
  return kind;
}

type Drop = { id: string; pointerId: number; row: number; where: 'before' | 'after' | 'into' } | null;

function PartsTree({
  rows,
  pickedId,
  ro,
  pick,
  remove,
  move,
}: {
  rows: Row[];
  pickedId: string | null;
  ro: boolean;
  pick: (id: string) => void;
  remove: (row: Row) => void;
  move: (id: string, parentId: string, index: number) => boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drop>(null);
  const focus = (id: string) => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-part-row="${CSS.escape(id)}"]`)?.focus());
  const byId = (id: string) => rows.find((x) => x.part.id === id)!;

  // Where a pointer over the tree would put the part: before or after a row, or inside a box (its right 60 %).
  const dropAt = (x: number, y: number): { row: number; where: 'before' | 'after' | 'into' } => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? [])];
    let row = items.findIndex((li) => y < li.getBoundingClientRect().bottom);
    if (row < 0) row = items.length - 1;
    const box = items[row]!.getBoundingClientRect();
    if (rows[row]!.part.kind === 'box' && x > box.left + box.width * 0.4) return { row, where: 'into' };
    return { row, where: y < box.top + box.height / 2 ? 'before' : 'after' };
  };
  const drop = (d: NonNullable<Drop>) => {
    const moving = byId(d.id);
    const target = rows[d.row]!;
    if (inside(moving.part, target.part.id)) return;
    if (d.where === 'into') {
      const kids = (target.part.children ?? []).filter((c) => c.id !== d.id);
      move(d.id, target.part.id, kids.length);
      return;
    }
    if (!target.parent) return;
    let index = target.index + (d.where === 'after' ? 1 : 0);
    // Counted without the part that moves.
    if (moving.parent?.id === target.parent.id && moving.index < index) index -= 1;
    if (moving.parent?.id === target.parent.id && moving.index === index) return;
    move(d.id, target.parent.id, index);
  };

  const onKey = (e: KeyboardEvent, row: Row) => {
    if (ro) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && row.parent) {
      e.preventDefault();
      remove(row);
      return;
    }
    if (!e.altKey || !row.parent) return;
    const kids = row.parent.children!;
    let ok = false;
    if (e.key === 'ArrowUp' && row.index > 0) ok = move(row.part.id, row.parent.id, row.index - 1);
    else if (e.key === 'ArrowDown' && row.index < kids.length - 1) ok = move(row.part.id, row.parent.id, row.index + 1);
    else if (e.key === 'ArrowLeft') {
      const holder = byId(row.parent.id);
      if (holder.parent) ok = move(row.part.id, holder.parent.id, holder.index + 1);
    } else if (e.key === 'ArrowRight') {
      const before = kids[row.index - 1];
      if (before?.kind === 'box') ok = move(row.part.id, before.id, before.children?.length ?? 0);
    } else return;
    e.preventDefault();
    if (ok) focus(row.part.id);
  };

  return (
    <>
      <ol ref={list} class="sim-parts" aria-label={t.sy.parts} title={ro ? undefined : t.sy.partsHint}>
        {rows.map((row, i) => (
          <li
            key={row.part.id}
            data-drop={drag && drag.row === i && drag.id !== row.part.id ? drag.where : undefined}
            style={{ paddingInlineStart: `${row.depth * 14}px` }}
          >
            {!ro && row.parent ? (
              <span
                class="sim-rule-drag"
                aria-hidden="true"
                title={t.sy.dragPart}
                onPointerDown={(e) => {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setDrag({ id: row.part.id, pointerId: e.pointerId, row: i, where: 'before' });
                }}
                onPointerMove={(e) => drag && drag.pointerId === e.pointerId && setDrag({ ...drag, ...dropAt(e.clientX, e.clientY) })}
                onPointerUp={(e) => {
                  if (!drag || drag.pointerId !== e.pointerId) return;
                  setDrag(null);
                  drop(drag);
                }}
                onPointerCancel={() => setDrag(null)}
              >
                ⋮⋮
              </span>
            ) : (
              <span class="sim-rule-drag" aria-hidden="true" />
            )}
            <button
              type="button"
              data-part-row={row.part.id}
              aria-current={row.part.id === pickedId ? 'true' : undefined}
              aria-describedby={ro ? undefined : 'sim-parts-hint'}
              onClick={() => pick(row.part.id)}
              onKeyDown={(e) => onKey(e, row)}
            >
              {partLabel(row.part)}
            </button>
          </li>
        ))}
      </ol>
      {!ro && (
        <p id="sim-parts-hint" class="sim-visually-hidden">
          {t.sy.partsHint}
        </p>
      )}
    </>
  );
}

/** Which style values a part of each kind has, by group. */
const GROUPS: { name: 'layout' | 'text' | 'size' | 'paint'; kinds: Part['kind'][]; keys: Key[] }[] = [
  { name: 'layout', kinds: ['box'], keys: ['direction', 'gap', 'padding', 'align', 'justify'] },
  { name: 'text', kinds: ['text'], keys: ['font', 'fontSize', 'fontWeight', 'letterSpacing', 'numerals', 'textAlign'] },
  { name: 'size', kinds: KINDS, keys: ['width', 'height', 'grow', 'position', 'top', 'right', 'bottom', 'left'] },
  { name: 'paint', kinds: KINDS, keys: ['background', 'color', 'radius', 'borderWidth', 'borderColor', 'opacity'] },
];
const CHOICES: Partial<Record<Key, readonly string[]>> = {
  direction: ['row', 'column'],
  align: ['start', 'center', 'end', 'stretch'],
  justify: ['start', 'center', 'end', 'between'],
  textAlign: ['start', 'center', 'end'],
  position: ['flow', 'absolute'],
  numerals: ['proportional', 'tabular'],
};
const LENGTHS: ReadonlySet<Key> = new Set(['gap', 'padding', 'top', 'right', 'bottom', 'left', 'radius', 'borderWidth', 'fontSize', 'letterSpacing', 'width', 'height']);
/** Values written as one for every side, or four: top, right, bottom, left. */
const SIDED: ReadonlySet<Key> = new Set(['padding', 'borderWidth']);
const PAINTS: ReadonlySet<Key> = new Set(['background', 'color', 'borderColor']);
const SIDES: ReadonlySet<Key> = new Set(['top', 'right', 'bottom', 'left']);
const OWN = '__own';

type SetStyle = (key: Key, value: PartStyle[Key] | undefined, gesture?: string) => boolean;

function PartFields({
  pack,
  part,
  state,
  ro,
  content,
  style,
}: {
  pack: SystemPack;
  part: Part;
  state: PartState;
  ro: boolean;
  content: (fields: { text?: Part['text']; icon?: Part['icon']; image?: Part['image'] }) => boolean;
  style: SetStyle;
}) {
  const rest = part.style ?? {};
  const over = state === 'rest' ? {} : (part.states?.[state] ?? {});
  const seen: PartStyle = { ...rest, ...over };
  const absolute = seen.position === 'absolute';
  return (
    <section class="sim-part-fields" aria-label={t.sy.partIn(partLabel(part), t.sy.states[state])} data-part-fields={part.id}>
      <h3 class="sim-system-section">
        {t.sy.kinds[part.kind]} · {t.sy.states[state]}
      </h3>
      {state === 'rest' && <PartContent part={part} ro={ro} set={content} />}
      {GROUPS.filter((g) => g.kinds.includes(part.kind)).map((g) => (
        <fieldset key={g.name} class="sim-field sim-part-group">
          <legend>{t.sy.groups[g.name]}</legend>
          {g.keys
            .filter((k) => !SIDES.has(k) || absolute)
            .map((k) => (
              <StyleField key={k} pack={pack} k={k} value={seen[k]} changed={state !== 'rest' && k in over} ro={ro} state={state} set={style} />
            ))}
        </fieldset>
      ))}
    </section>
  );
}

function PartContent({ part, ro, set }: { part: Part; ro: boolean; set: (fields: { text?: Part['text']; icon?: Part['icon']; image?: Part['image'] }) => boolean }) {
  if (part.kind === 'text') {
    const slot = typeof part.text === 'object' ? part.text.slot : null;
    return (
      <>
        <Select
          label={t.sy.content}
          value={slot ?? OWN}
          options={[[OWN, t.sy.literal], ...SlotSchema.options.map((s) => [s, t.sy.slots[s] ?? s] as const)]}
          onChange={(x) => set({ text: x === OWN ? (typeof part.text === 'string' ? part.text : t.sy.newText) : { slot: x as (typeof SlotSchema.options)[number] } })}
        />
        {slot === null && !ro && <TextInput label={t.sy.text} value={typeof part.text === 'string' ? part.text : ''} commit={(text) => set({ text })} />}
      </>
    );
  }
  if (part.kind === 'icon') {
    // Besides the runtime's icons, the slot `cursor`: the runtime puts the shape for the pointer's state.
    const value = typeof part.icon === 'object' ? CURSOR_SLOT : (part.icon ?? '');
    const options = [...IconSchema.options.map((i) => [i, t.sy.icons[i] ?? i] as const), [CURSOR_SLOT, t.sy.icons.cursor ?? CURSOR_SLOT] as const];
    return <Select label={t.sy.icon} value={value} options={options} onChange={(x) => set({ icon: x === CURSOR_SLOT ? { slot: 'cursor' } : (x as (typeof IconSchema.options)[number]) })} />;
  }
  if (part.kind === 'image') {
    const file = typeof part.image === 'string' ? part.image : null;
    return (
      <>
        <Select label={t.sy.image} value={file === null ? 'slot' : OWN} options={[['slot', t.sy.slots['icon'] ?? ''], [OWN, t.sy.packFile]]} onChange={(x) => set({ image: x === 'slot' ? { slot: 'icon' } : (file ?? 'image.png') })} />
        {file !== null && !ro && <TextInput label={t.sy.packFile} mono value={file} invalidHint={t.sy.badFile} commit={(text) => text.trim() !== '' && set({ image: text.trim() })} />}
      </>
    );
  }
  return null;
}

/** One style value: a role of the pack's tokens, a choice, or a value of its own; empty takes it back. */
function StyleField({ pack, k, value, changed, ro, state, set }: { pack: SystemPack; k: Key; value: PartStyle[Key]; changed: boolean; ro: boolean; state: PartState; set: SetStyle }) {
  const [own, setOwn] = useState(false);
  const name = t.sy.styleKeys[k] ?? k;
  const empty = state === 'rest' ? t.sy.unset : t.sy.asRest;
  const label = changed ? `${name} · ${t.sy.changed}` : name;
  const shown = (v: unknown): string => (typeof v === 'object' && v && 'token' in v ? String((v as { token: string }).token) : v === undefined ? '' : String(v));
  const wrap = (field: ComponentChild) => (
    <div class="sim-style-field" data-style={k} data-changed={changed ? '' : undefined}>
      {field}
      {changed && !ro && (
        <button type="button" class="sim-link" aria-label={t.sy.takeBack(name)} title={t.sy.takeBack(name)} onClick={() => set(k, undefined)}>
          {t.sy.asRest}
        </button>
      )}
    </div>
  );

  if (ro) {
    return wrap(
      <div class="sim-field">
        <span>{label}</span>
        <span class="sim-mono">{Array.isArray(value) ? value.map(shown).join(' ') : shown(value) || '—'}</span>
      </div>,
    );
  }
  if (CHOICES[k]) {
    return wrap(<Select label={label} value={shown(value)} options={[['', empty], ...CHOICES[k]!.map((c) => [c, t.sy.choices[c] ?? c] as const)]} onChange={(x) => set(k, (x === '' ? undefined : x) as never)} />);
  }
  if (k === 'font') {
    const roles = Object.keys(pack.tokens.typography);
    return wrap(<Select label={label} value={shown(value)} options={[['', empty], ...roles.map((r) => [`typography.${r}`, t.sy.typeRoles[r] ?? r] as const)]} onChange={(x) => set(k, x === '' ? undefined : { token: x })} />);
  }
  // Four sides: written as four numbers or shape roles, or one value for all.
  const sided = (text: string, g?: string): boolean => {
    const parts = text.trim().split(/\s+/);
    if (parts.length !== 1 && parts.length !== 4) return false;
    const nums = parts.map((p) => (/^shape\.[A-Za-z0-9_-]+$/.test(p) ? { token: p } : Number(p)));
    if (nums.some((n) => typeof n === 'number' && !Number.isFinite(n))) return false;
    return set(k, (nums.length === 1 ? nums[0] : nums) as never, g);
  };
  if (SIDED.has(k) && Array.isArray(value)) {
    return wrap(<TextInput label={label} mono value={value.map(shown).join(' ')} invalidHint={t.sy.badLength} commit={sided} />);
  }
  const numeric = !PAINTS.has(k);
  const tokens = PAINTS.has(k) ? Object.keys(pack.tokens.color).map((r) => [`color.${r}`, t.se.colorRoles[r] ?? r] as const) : LENGTHS.has(k) ? Object.keys(pack.tokens.shape).map((r) => [`shape.${r}`, t.sy.shapeRoles[r] ?? r] as const) : [];
  const sizes = k === 'width' || k === 'height' ? (['fill', 'hug'] as const).map((s) => [s, t.sy.choices[s]!] as const) : [];
  const literal = value !== undefined && !(typeof value === 'object') && !(sizes.some(([s]) => s === value));
  const mode = own || literal ? OWN : shown(value);
  return wrap(
    <>
      <Select
        label={label}
        value={mode}
        options={[['', empty], ...sizes, ...tokens, [OWN, t.sy.ownValue]]}
        onChange={(x) => {
          setOwn(x === OWN);
          if (x === OWN) return;
          set(k, (x === '' ? undefined : x === 'fill' || x === 'hug' ? x : { token: x }) as never);
        }}
      />
      {mode === OWN && (
        <TextInput
          label={t.sy.ownOf(name)}
          mono
          value={literal ? String(value) : ''}
          invalidHint={SIDED.has(k) ? t.sy.badLength : numeric ? t.sy.badNumber : t.sy.unsafe}
          commit={(text, g) => {
            const s = text.trim();
            if (s === '') return false;
            if (SIDED.has(k)) return sided(s, g);
            if (!numeric) return set(k, s as never, g);
            const n = Number(s);
            return Number.isFinite(n) && set(k, n as never, g);
          }}
        />
      )}
    </>,
  );
}
