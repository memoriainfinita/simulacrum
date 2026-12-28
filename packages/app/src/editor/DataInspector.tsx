// SPDX-License-Identifier: GPL-3.0-or-later
// The Inspector of a medium, a variable, a message or a remote command
// (boards P and Q, with the detail in the shared Inspector: decided by mykl on
// 2026-11-30). Each change is one step of the history; typing a name is one
// step while the field keeps the focus.
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import {
  addOption,
  changeVariableType,
  remove,
  removeOption,
  renameOption,
  setSystemInitial,
  update,
  usages,
  valueUsages,
  type Media,
  type Ref,
  type SystemVariableId,
  type VariableDef,
} from '@simulacrum/core';
import { t } from '../i18n.ts';
import { describePlaces, freshName, messagePlaces, type Place } from './dataModel.ts';
import { importDeps, mediaBytes, trashMedia, useFileSizes } from './MediaPanel.tsx';
import { ACCEPT, replaceFile } from './mediaImport.ts';
import { MediaPreview } from './mediaView.tsx';
import type { EditorContext } from './panels.tsx';
import type { EditorStore } from './store.ts';
import { formatBytes } from './dataModel.ts';
import { clockTime } from './words.ts';

let gestures = 0;

/** A text field whose typing is one step of the history while it keeps the focus. */
function TextField({ label, value, onChange, mono }: { label: string; value: string; onChange: (value: string, gesture: string | undefined) => boolean; mono?: boolean }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label class="sim-field">
      <span>{label}</span>
      <input
        class={mono ? 'sim-mono' : undefined}
        value={draft ?? value}
        onFocus={() => (gesture.current = `field-${++gestures}`)}
        onBlur={() => {
          gesture.current = null;
          setDraft(null);
        }}
        onInput={(e) => {
          const v = (e.target as HTMLInputElement).value;
          setDraft(v);
          if (v.trim() !== '') onChange(v, gesture.current ?? undefined);
        }}
        aria-invalid={draft !== null && draft !== value}
      />
    </label>
  );
}

/** "Para qué sirve" (2026-12-28): free text the operator's panel shows; empty takes it away. */
function PurposeField({ value, onChange }: { value: string | undefined; onChange: (value: string | undefined, gesture: string | undefined) => boolean }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label class="sim-field">
      <span>{t.purpose}</span>
      <textarea
        class="sim-input"
        rows={2}
        value={draft ?? value ?? ''}
        placeholder={t.purposePlaceholder}
        data-purpose
        onFocus={() => (gesture.current = `purpose-${++gestures}`)}
        onBlur={() => {
          gesture.current = null;
          setDraft(null);
        }}
        onInput={(e) => {
          const v = (e.target as HTMLTextAreaElement).value;
          setDraft(v);
          onChange(v.trim() === '' ? undefined : v, gesture.current ?? undefined);
        }}
      />
    </label>
  );
}

/** Asks before removing something that is used, and says how many times. */
function RemoveButton({ label, confirmText, confirmLabel, uses, onRemove }: { label: string; confirmText: string; confirmLabel: string; uses: number; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" aria-expanded={uses > 0 ? asking : undefined} onClick={() => (uses > 0 ? setAsking(!asking) : onRemove())}>
          {label}
        </button>
      </div>
      {asking && (
        <div role="alertdialog" aria-label={label} class="sim-confirm">
          <p>{confirmText}</p>
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button sim-danger" ref={(b) => b?.focus()} onClick={onRemove}>
              {confirmLabel}
            </button>
            <button type="button" class="sim-button" onClick={() => setAsking(false)}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function Places({ heading, places, store }: { heading: string; places: Place[]; store: EditorStore }) {
  const current = store.scene.value.id;
  return (
    <section class="sim-places" aria-label={heading}>
      <h3>{heading}</h3>
      {places.length === 0 ? (
        <p class="sim-hint">{t.noUses}</p>
      ) : (
        <ul>
          {places.map((p) => (
            <li key={p.text}>
              {p.screenId && p.sceneId === current ? (
                <button
                  type="button"
                  class="sim-place"
                  title={t.goToScreen(p.text)}
                  onClick={() => {
                    store.setDevice(p.deviceId!);
                    store.select({ kind: 'screen', screenId: p.screenId! });
                  }}
                >
                  {p.text}
                </button>
              ) : (
                <span class="sim-place">{p.text}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ComponentChildren][] }) {
  return (
    <dl class="sim-facts">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- media

export function MediaInspector({ ctx, media }: { ctx: EditorContext; media: Media }) {
  const { store } = ctx;
  const project = store.project.value;
  const sizes = useFileSizes(ctx);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const list = usages(project, { kind: 'media', id: media.id });
  const scenes = new Set(list.map((u) => u.sceneId).filter((s) => s !== undefined)).size;
  const bytes = mediaBytes(media, sizes);
  const timed = media.kind === 'sound' || media.kind === 'video';
  const ref: Ref = { kind: 'media', mediaId: media.id };
  const replace = async (file: File) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await replaceFile(importDeps(ctx), media.id, file);
      if (r.status === 'ok') setMessage(r.noDuration ? t.noDuration(media.name) : t.replaced(media.name));
      else if (r.rejection.reason === 'space') setMessage(t.rejected.space(file.name, formatBytes(r.rejection.missingBytes ?? 0)));
      else if (r.rejection.reason === 'kind') setMessage(t.rejected.kind(file.name, t.mediaKind[media.kind]!.toLocaleLowerCase()));
      else setMessage(t.rejected[r.rejection.reason](file.name));
    } finally {
      setBusy(false);
    }
  };
  const facts: [string, ComponentChildren][] = [[t.kind, t.mediaKind[media.kind]]];
  if (media.width !== undefined && media.height !== undefined) facts.push([t.mediaSize, <span class="sim-mono">{`${media.width} × ${media.height}`}</span>]);
  if (timed) facts.push([t.mediaDuration, media.durationUs !== undefined ? <span class="sim-mono">{clockTime(media.durationUs)}</span> : t.noDurationShort]);
  if (bytes !== undefined) facts.push([t.mediaWeight, <span class="sim-mono">{formatBytes(bytes)}</span>]);
  return (
    <form class="sim-inspector-form" aria-label={`${t.mediaHeading}: ${media.name}`} onSubmit={(e) => e.preventDefault()} data-inspector="media">
      <h2 class="sim-inspector-heading">{t.mediaHeading}</h2>
      <MediaPreview ctx={ctx} media={media} />
      <TextField key={media.id} label={t.name} value={media.name} onChange={(name, g) => store.apply(update(store.project.peek(), ref, { name }), g, { code: 'rename', params: { name } })} />
      <Facts rows={facts} />
      <Places heading={t.usedIn} places={describePlaces(project, list, t, true)} store={store} />
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? t.importing : t.replace}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept={ACCEPT}
          data-replace
          onChange={(e) => {
            const el = e.target as HTMLInputElement;
            const file = el.files?.[0];
            el.value = '';
            if (file) void replace(file);
          }}
        />
      </div>
      {message && (
        <p role="status" class="sim-hint">
          {message}
        </p>
      )}
      <RemoveButton label={t.mediaDelete} confirmText={t.mediaDeleteUsed(list.length, scenes)} confirmLabel={t.deleteConfirm} uses={list.length} onRemove={() => trashMedia(store, media.id)} />
    </form>
  );
}

// ---------------------------------------------------------------- variables

const SYSTEM_RANGE: Record<SystemVariableId, [number, number, number]> = {
  'system:battery': [0, 100, 1],
  'system:signal': [0, 4, 1],
  'system:wifi': [0, 3, 1],
};

function InitialValue({ def, onChange }: { def: VariableDef; onChange: (value: boolean | number | string, gesture: string | undefined) => void }) {
  const gesture = useRef<string | null>(null);
  const focus = {
    onFocus: () => void (gesture.current = `initial-${++gestures}`),
    onBlur: () => void (gesture.current = null),
  };
  const label = t.initialEachTake;
  if (def.type === 'boolean' || def.type === 'option') {
    const options = def.type === 'boolean' ? [t.yes, t.no] : (def.options ?? []);
    const current = def.type === 'boolean' ? (def.initial ? t.yes : t.no) : String(def.initial);
    return (
      <label class="sim-field">
        <span>{label}</span>
        <select class="sim-input" aria-label={label} value={current} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          onChange(def.type === 'boolean' ? v === t.yes : v, undefined);
        }}>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const onInput = (e: Event) => {
    const el = e.target as HTMLInputElement;
    if (def.type !== 'number') return onChange(el.value, gesture.current ?? undefined);
    if (el.value !== '' && Number.isFinite(el.valueAsNumber)) onChange(el.valueAsNumber, gesture.current ?? undefined);
  };
  return (
    <label class="sim-field">
      <span>{label}</span>
      {def.type === 'number' ? (
        <input class="sim-input sim-mono" type="number" value={String(def.initial)} {...focus} onInput={onInput} />
      ) : (
        <input class="sim-input sim-mono" type="text" value={String(def.initial)} {...focus} onInput={onInput} />
      )}
    </label>
  );
}

function OptionsEditor({ store, def, sceneId }: { store: EditorStore; def: VariableDef; sceneId: string }) {
  const ref = { kind: 'variable' as const, sceneId, id: def.id };
  const options = def.options ?? [];
  const [asking, setAsking] = useState<number | null>(null);
  const othersUsing = (value: string) => valueUsages(store.project.value, sceneId, def.id, value).filter((u) => u.field !== 'initial').length;
  return (
    <fieldset class="sim-field sim-options">
      <legend>{t.options}</legend>
      <ol>
        {options.map((o, i) => (
          <li key={`${i}`}>
            <OptionName value={o} index={i} onRename={(name, g) => store.apply(renameOption(store.project.peek(), ref, i, name), g, { code: 'renameOption', params: { name } })} />
            <button
              type="button"
              class="sim-link"
              aria-label={t.removeOptionNamed(o)}
              disabled={options.length === 1}
              title={options.length === 1 ? t.noticeLastOption : undefined}
              onClick={() => (othersUsing(o) > 0 ? setAsking(i) : store.apply(removeOption(store.project.peek(), ref, i)))}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      {asking !== null && options[asking] !== undefined && (
        <div role="alertdialog" aria-label={t.removeOptionNamed(options[asking]!)} class="sim-confirm">
          <p>{t.removeOptionUsed(options[asking]!, othersUsing(options[asking]!))}</p>
          <div class="sim-inspector-actions">
            <button
              type="button"
              class="sim-button sim-danger"
              ref={(b) => b?.focus()}
              onClick={() => {
                store.apply(removeOption(store.project.peek(), ref, asking));
                setAsking(null);
              }}
            >
              {t.remove}
            </button>
            <button type="button" class="sim-button" onClick={() => setAsking(null)}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" onClick={() => store.apply(addOption(store.project.peek(), ref, freshName(t.newOption, options)))}>
          {t.addOption}
        </button>
      </div>
    </fieldset>
  );
}

function OptionName({ value, index, onRename }: { value: string; index: number; onRename: (name: string, gesture: string | undefined) => boolean }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      class="sim-input"
      aria-label={t.optionName(index + 1)}
      value={draft ?? value}
      onFocus={() => (gesture.current = `option-${++gestures}`)}
      onBlur={() => {
        gesture.current = null;
        setDraft(null);
      }}
      onInput={(e) => {
        const v = (e.target as HTMLInputElement).value;
        setDraft(v);
        if (v.trim() !== '') onRename(v, gesture.current ?? undefined);
      }}
      aria-invalid={draft !== null && draft !== value}
    />
  );
}

export function VariableInspector({ ctx, def }: { ctx: EditorContext; def: VariableDef }) {
  const { store } = ctx;
  const project = store.project.value;
  const sceneId = store.scene.value.id;
  const ref = { kind: 'variable' as const, sceneId, id: def.id };
  const list = usages(project, { kind: 'variable', sceneId, id: def.id });
  const [pendingType, setPendingType] = useState<VariableDef['type'] | null>(null);
  const setType = (type: VariableDef['type']) => {
    setPendingType(null);
    store.apply(changeVariableType(store.project.peek(), ref, type, t.optionName(1)), undefined, { code: 'variableType', params: { name: def.name } });
  };
  return (
    <form class="sim-inspector-form" aria-label={`${t.variableHeading}: ${def.name}`} onSubmit={(e) => e.preventDefault()} data-inspector="variable">
      <h2 class="sim-inspector-heading">{t.variableHeading}</h2>
      <TextField key={def.id} label={t.name} value={def.name} mono onChange={(name, g) => store.apply(update(store.project.peek(), ref, { name }), g, { code: 'rename', params: { name } })} />
      <label class="sim-field">
        <span>{t.kind}</span>
        <select
          class="sim-input"
          aria-label={t.kind}
          value={pendingType ?? def.type}
          onChange={(e) => {
            const type = (e.target as HTMLSelectElement).value as VariableDef['type'];
            if (type === def.type) setPendingType(null);
            else if (list.length > 0) setPendingType(type);
            else setType(type);
          }}
        >
          {(['boolean', 'number', 'text', 'option'] as const).map((k) => (
            <option key={k} value={k}>
              {t.varTypes[k]}
            </option>
          ))}
        </select>
      </label>
      {pendingType && (
        <div role="alertdialog" aria-label={t.changeType} class="sim-confirm">
          <p>{t.typeChangeUsed(list.length)}</p>
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button sim-danger" ref={(b) => b?.focus()} onClick={() => setType(pendingType)}>
              {t.changeType}
            </button>
            <button type="button" class="sim-button" onClick={() => setPendingType(null)}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
      {def.type === 'option' && <OptionsEditor store={store} def={def} sceneId={sceneId} />}
      <InitialValue key={`${def.id}:${def.type}`} def={def} onChange={(initial, g) => store.apply(update(store.project.peek(), ref, { initial }), g, { code: 'update', params: { kind: 'variable', name: def.name } })} />
      <label class="sim-check">
        <input type="checkbox" checked={def.showInOperator} onChange={(e) => store.apply(update(store.project.peek(), ref, { showInOperator: (e.target as HTMLInputElement).checked }))} />
        {t.showInOperator}
      </label>
      <PurposeField key={`purpose:${def.id}`} value={def.purpose} onChange={(purpose, g) => store.apply(update(store.project.peek(), ref, { purpose }), g, { code: 'update', params: { kind: 'variable', name: def.name } })} />
      <Places heading={t.usedIn} places={describePlaces(project, list, t, false)} store={store} />
      <RemoveButton
        label={t.remove}
        confirmText={t.removeUsed(t.kinds['variable']!, list.length)}
        confirmLabel={t.remove}
        uses={list.length}
        onRemove={() => store.apply(remove(store.project.peek(), ref))}
      />
    </form>
  );
}

export function SystemVariableInspector({ ctx, def }: { ctx: EditorContext; def: VariableDef }) {
  const { store } = ctx;
  const project = store.project.value;
  const sceneId = store.scene.value.id;
  const id = def.id as SystemVariableId;
  const [min, max, step] = SYSTEM_RANGE[id];
  const gesture = useRef<string | null>(null);
  const list = usages(project, { kind: 'variable', sceneId, id });
  const name = t.systemNames[id] ?? def.name;
  return (
    <form class="sim-inspector-form" aria-label={`${t.variableHeading}: ${name}`} onSubmit={(e) => e.preventDefault()} data-inspector="system-variable">
      <h2 class="sim-inspector-heading">{t.variableHeading}</h2>
      <p class="sim-inspector-title">
        <span class="sim-mono">{name}</span> <span class="sim-chip">{t.systemChip}</span>
      </p>
      <Facts rows={[[t.kind, t.varTypes['number']]]} />
      <label class="sim-field">
        <span>{t.initialEachTake}</span>
        <input
          class="sim-input sim-mono"
          type="number"
          min={min}
          max={max}
          step={step}
          value={String(def.initial)}
          onFocus={() => (gesture.current = `system-${++gestures}`)}
          onBlur={() => (gesture.current = null)}
          onInput={(e) => {
            const n = (e.target as HTMLInputElement).valueAsNumber;
            if (Number.isInteger(n) && n >= min && n <= max) store.apply(setSystemInitial(store.project.peek(), sceneId, id, n), gesture.current ?? undefined);
          }}
        />
      </label>
      <Places heading={t.usedIn} places={describePlaces(project, list, t, false)} store={store} />
    </form>
  );
}

// ---------------------------------------------------------------- messages and commands

export function MessageInspector({ ctx, id }: { ctx: EditorContext; id: string }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const m = scene.messages.find((x) => x.id === id);
  if (!m) return null;
  const ref = { kind: 'message' as const, sceneId: scene.id, id };
  const { sent, received } = messagePlaces(project, scene, id);
  const devices = scene.participants.map((p) => ({ id: p.deviceId, name: project.devices.find((d) => d.id === p.deviceId)?.name ?? p.deviceId }));
  const pick = (field: 'from' | 'to', value: string) => {
    // Choosing as sender the device it goes to swaps them, so the message never goes to itself.
    const other = field === 'from' ? 'to' : 'from';
    const fields: Record<string, string> = { [field]: value };
    if (m[other] === value) fields[other] = m[field];
    store.apply(update(store.project.peek(), ref, fields));
  };
  const select = (field: 'from' | 'to', label: string) => (
    <label class="sim-field">
      <span>{label}</span>
      <select class="sim-input" aria-label={label} value={m[field]} onChange={(e) => pick(field, (e.target as HTMLSelectElement).value)}>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
        {!devices.some((d) => d.id === m[field]) && <option value={m[field]}>{m[field]}</option>}
      </select>
    </label>
  );
  return (
    <form class="sim-inspector-form" aria-label={`${t.messageHeading}: ${m.name}`} onSubmit={(e) => e.preventDefault()} data-inspector="message">
      <h2 class="sim-inspector-heading">{t.messageHeading}</h2>
      <TextField key={m.id} label={t.name} value={m.name} mono onChange={(name, g) => store.apply(update(store.project.peek(), ref, { name }), g, { code: 'rename', params: { name } })} />
      {select('from', t.colFrom)}
      {select('to', t.colTo)}
      <Places heading={t.sentIn} places={describePlaces(project, sent, t, false)} store={store} />
      <Places heading={t.receivedIn} places={describePlaces(project, received, t, false)} store={store} />
      <RemoveButton
        label={t.remove}
        confirmText={t.removeUsed(t.kinds['message']!, sent.length + received.length)}
        confirmLabel={t.remove}
        uses={sent.length + received.length}
        onRemove={() => store.apply(remove(store.project.peek(), ref))}
      />
    </form>
  );
}

export function CommandInspector({ ctx, id }: { ctx: EditorContext; id: string }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const c = scene.commands.find((x) => x.id === id);
  if (!c) return null;
  const ref = { kind: 'command' as const, sceneId: scene.id, id };
  const list = usages(project, { kind: 'command', sceneId: scene.id, id });
  return (
    <form class="sim-inspector-form" aria-label={`${t.commandHeading}: ${c.name}`} onSubmit={(e) => e.preventDefault()} data-inspector="command">
      <h2 class="sim-inspector-heading">{t.commandHeading}</h2>
      <TextField key={c.id} label={t.name} value={c.name} onChange={(name, g) => store.apply(update(store.project.peek(), ref, { name }), g, { code: 'rename', params: { name } })} />
      <Facts rows={[[t.colFiredFrom, t.operator]]} />
      <PurposeField key={`purpose:${c.id}`} value={c.purpose} onChange={(purpose, g) => store.apply(update(store.project.peek(), ref, { purpose }), g, { code: 'update', params: { kind: 'command', name: c.name } })} />
      <Places heading={t.listenedIn} places={describePlaces(project, list, t, false)} store={store} />
      <RemoveButton label={t.remove} confirmText={t.removeUsed(t.kinds['command']!, list.length)} confirmLabel={t.remove} uses={list.length} onRemove={() => store.apply(remove(store.project.peek(), ref))} />
    </form>
  );
}
