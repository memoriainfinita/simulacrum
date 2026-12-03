// SPDX-License-Identifier: GPL-3.0-or-later
// The Sistema panel (boards I and M3): the packs, the selected pack's
// components kept to a type of device, and the component drawn as the runtime
// draws it, in each of its states. The pack's data goes to the Inspector.
// When the panel is narrow (a phone) the lists and the component take the
// whole panel in turn, with Volver.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addComponent, ComponentRoleSchema, freeComponentId, directionOf, formatFictionDate, formatFictionTime, type Component, type ComponentRole, type SystemPack } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { fontVar, packFileUrl, usePackFonts } from '../system/fonts.ts';
import { KeyboardView } from '../system/keyboard.tsx';
import { PartView, type PartContext, type Slots } from '../system/part.tsx';
import { packColor } from '../system/tokens.ts';
import type { EditorContext } from './panels.tsx';
import { ImportPackButton } from './PackImport.tsx';
import { Select } from './RuleInspector.tsx';
import { componentsOf, packEntries, statesOf, type PackEntry, type TypeFilter } from './systemModel.ts';

const FILTERS: TypeFilter[] = ['all', 'handheld', 'desktop'];
type State = ReturnType<typeof statesOf>[number];

export function SystemPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const entries = packEntries(project);
  const selection = store.selection.value;
  // The pack shown: the one selected, else the one of the device whose flow is open.
  const openSystem = project.devices.find((d) => d.id === store.deviceId.value)?.profile.systemId;
  const key = selection?.kind === 'system' ? selection.id : (openSystem ?? entries[0]?.key);
  const entry = (key ? entries.find((e) => e.key === key) : undefined) ?? entries[0] ?? null;
  const componentId = selection?.kind === 'system' && selection.id === entry?.key ? (selection.component ?? null) : null;
  const [filter, setFilter] = useState<TypeFilter>('all');
  if (!entry) return <p class="sim-empty">{t.sy.noPacks}</p>;
  const components = componentsOf(entry.pack, filter);
  const component = componentId ? (entry.located.components.find((c) => c.id === componentId) ?? null) : null;
  const sel = selection?.kind === 'system' && component ? selection : null;
  // The state seen and edited, and the part edited, live in the selection: the Inspector edits them.
  const state: State = sel?.state && statesOf(component!).includes(sel.state) ? sel.state : 'rest';
  const partId = sel?.partId ?? null;
  const pick = (id: string, c?: string) => store.select(c ? { kind: 'system', id, component: c } : { kind: 'system', id });
  // A role can be added for the pack's device types that have none of it.
  const lacking = (r: ComponentRole) => entry.pack.deviceTypes.filter((type) => !entry.pack.components.some((c) => c.role === r && c.deviceTypes.includes(type)));
  const missing = entry.editable && !store.readOnly.value ? ComponentRoleSchema.options.filter((r) => lacking(r).length > 0) : [];
  const add = (r: string) => {
    if (!entry.ref || !r) return;
    const role = r as ComponentRole;
    const component: Component = { id: freeComponentId(entry.pack, role), role, deviceTypes: lacking(role), root: { id: 'root', kind: 'box' } };
    if (store.apply(addComponent(store.project.peek(), entry.ref.id, component), undefined, { code: 'addComponent', params: { kind: 'system', id: entry.ref.id, name: entry.name, role, componentId: component.id } })) {
      setFilter('all');
      pick(entry.key, component.id);
    }
  };
  return (
    <div class="sim-system" data-open={component ? 'component' : 'lists'}>
      <aside class="sim-system-lists" aria-label={t.panels.system}>
        <div class="sim-system-headrow">
          <h3 class="sim-system-head">{t.sy.packs}</h3>
          <ImportPackButton ctx={ctx} />
        </div>
        <ul class="sim-system-list" aria-label={t.sy.packs}>
          {entries.map((e) => (
            <li key={e.key}>
              <button type="button" class="sim-system-item" aria-current={e.key === entry.key ? 'true' : undefined} onClick={() => pick(e.key)}>
                <span>{e.name}</span>
                <small>{e.editable ? t.sy.own : t.sy.builtin} · {typesText(e.pack.deviceTypes)}</small>
              </button>
            </li>
          ))}
        </ul>
        <h3 class="sim-system-head">{t.sy.components}</h3>
        <div class="sim-chips" role="group" aria-label={t.sy.typeFilter}>
          {FILTERS.map((f) => (
            <button key={f} type="button" class="sim-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t.sy.filter[f]}
            </button>
          ))}
        </div>
        {components.length === 0 ? (
          <p class="sim-empty">{t.sy.noComponents}</p>
        ) : (
          <ul class="sim-system-list" aria-label={t.sy.components}>
            {components.map((c) => (
              <li key={c.id}>
                <button type="button" class="sim-system-item" aria-current={c.id === componentId ? 'true' : undefined} onClick={() => pick(entry.key, c.id)}>
                  <span>{t.sy.roles[c.role]}</span>
                  <small>{typesText(c.deviceTypes)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {missing.length > 0 && (
          <Select label={t.sy.addComponent} value="" options={[['', t.sy.addComponentPick], ...missing.map((r) => [r, t.sy.roles[r] ?? r] as const)]} onChange={add} />
        )}
      </aside>
      <section class="sim-system-view" aria-label={component ? componentLabel(entry.pack, component) : t.sy.preview}>
        {component ? (
          <>
            <div class="sim-system-viewbar">
              <button type="button" class="sim-link sim-system-back" onClick={() => pick(entry.key)}>
                {t.sy.back}
              </button>
              <div class="sim-segmented" role="tablist" aria-label={t.sy.statesLabel}>
                {statesOf(component).map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={state === s} onClick={() => sel && store.select({ ...sel, state: s })}>
                    {t.sy.states[s]}
                  </button>
                ))}
              </div>
            </div>
            <ComponentPreview
              ctx={ctx}
              entry={entry}
              component={component}
              state={state}
              partId={partId}
              onPart={(id) => sel && store.select({ ...sel, partId: id })}
            />
          </>
        ) : (
          <p class="sim-empty">{t.sy.pickComponent}</p>
        )}
      </section>
    </div>
  );
}

export function typesText(types: readonly string[]): string {
  return types.map((x) => t.sc.types[x as 'phone']).join(' · ');
}

/** The component's role, and its device types when the pack has another of that role. */
export function componentLabel(pack: SystemPack, component: Component): string {
  const role = t.sy.roles[component.role] ?? component.role;
  return pack.components.some((c) => c !== component && c.id !== component.id && c.role === component.role) ? `${role} · ${typesText(component.deviceTypes)}` : role;
}

/** Where a component sits on the device: the whole screen, a band, or its own size. */
const FULL: ReadonlySet<Component['role']> = new Set(['lockScreen', 'call', 'desktop']);
const BANDS: Partial<Record<Component['role'], number>> = { statusBar: 44, navigation: 34, taskbar: 48 };

/** Size of the device the component is drawn for: the project's first of a type it declares, or a usual one. */
function frameFor(ctx: EditorContext, component: Component): { w: number; h: number } {
  const device = ctx.store.project.value.devices.find((d) => component.deviceTypes.includes(d.type));
  if (device) return { w: device.profile.width, h: device.profile.height };
  return component.deviceTypes.includes('phone') || component.deviceTypes.includes('tablet') ? { w: 390, h: 844 } : { w: 1280, h: 800 };
}

/** The component with example data, in the chosen state, scaled to the panel. */
function ComponentPreview({
  ctx,
  entry,
  component,
  state,
  partId,
  onPart,
}: {
  ctx: EditorContext;
  entry: PackEntry;
  component: Component;
  state: State;
  partId: string | null;
  onPart: (id: string) => void;
}) {
  const pack: SystemPack = entry.located;
  const scene = ctx.store.scene.value;
  const participant = ctx.store.participant.value;
  const locale = participant?.locale ?? scene.locale;
  usePackFonts(pack, ctx.files);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The part edited, outlined where it is drawn (a key of the keyboard is drawn once per key).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.querySelectorAll('[data-picked]').forEach((x) => x.removeAttribute('data-picked'));
    if (partId) el.querySelectorAll(`[data-part="${CSS.escape(partId)}"]`).forEach((x) => x.setAttribute('data-picked', ''));
  });
  const device = frameFor(ctx, component);
  const full = FULL.has(component.role);
  const band = BANDS[component.role];
  const size = full ? device : { w: device.w, h: band ?? device.h };
  const scale = room.w > 0 && room.h > 0 ? Math.min(1, (room.w - 32) / size.w, (room.h - 32) / size.h) : 1;
  const instant = Date.UTC(2026, 10, 4, 21, 47);
  const slots: Slots = {
    time: formatFictionTime(instant, locale),
    date: formatFictionDate(instant, locale),
    battery: 80,
    signal: 3,
    wifi: 2,
    carrier: t.sy.sample.carrier,
    app: t.sy.sample.app,
    title: t.sy.sample.title,
    text: t.sy.sample.text,
    key: t.sy.sample.key,
    icon: null,
  };
  const states = new Set<string>(state === 'rest' ? [] : [state]);
  const partCtx: PartContext = { pack, slots, states, packFile: (p) => packFileUrl(p, ctx.files) };
  const inner =
    component.role === 'keyboard' ? (
      <KeyboardView component={component} ctx={partCtx} locale={locale} pressed={state === 'pressed' ? t.sy.sample.key : null} />
    ) : (
      <PartView part={component.root} ctx={partCtx} />
    );
  return (
    // A click picks the part under it; the parts tree in the Inspector is the keyboard's way.
    <div
      ref={box}
      class="sim-system-stage"
      onClick={(e) => {
        const hit = (e.target as Element).closest('[data-part]');
        const id = hit?.getAttribute('data-part');
        if (id && box.current?.contains(hit)) onPart(id);
      }}
    >
      <div
        class="sim-system-device"
        data-component={component.role}
        data-component-id={component.id}
        lang={locale}
        dir={directionOf(locale)}
        style={{
          ...fontVar(pack, locale),
          width: `${size.w}px`,
          height: full || band ? `${size.h}px` : undefined,
          background: packColor(pack, 'background', '#000'),
          color: packColor(pack, 'text', '#fff'),
          transform: `scale(${scale})`,
          '--sim-preview-scale': String(scale),
          display: 'flex',
          flexDirection: 'column',
          justifyContent: band || full ? 'stretch' : 'center',
          alignItems: full || band || component.role === 'keyboard' ? 'stretch' : 'center',
          padding: full || band || component.role === 'keyboard' ? 0 : '16px',
        }}
      >
        {inner}
      </div>
    </div>
  );
}

