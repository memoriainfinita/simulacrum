// SPDX-License-Identifier: GPL-3.0-or-later
// The Sistema panel (boards I and M3): the packs, the selected pack's
// components kept to a type of device, and the component drawn as the runtime
// draws it, in each of its states. The pack's data goes to the Inspector.
// When the panel is narrow (a phone) the lists and the component take the
// whole panel in turn, with Volver.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { directionOf, formatFictionDate, formatFictionTime, type Component, type SystemPack } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { fontVar, packFileUrl, usePackFonts } from '../system/fonts.ts';
import { KeyboardView } from '../system/keyboard.tsx';
import { PartView, type PartContext, type Slots } from '../system/part.tsx';
import { packColor } from '../system/tokens.ts';
import type { EditorContext } from './panels.tsx';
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
  const role = selection?.kind === 'system' && selection.id === entry?.key ? (selection.role ?? null) : null;
  const [filter, setFilter] = useState<TypeFilter>('all');
  const [state, setState] = useState<State>('rest');
  if (!entry) return <p class="sim-empty">{t.sy.noPacks}</p>;
  const components = componentsOf(entry.pack, filter);
  const component = role ? (entry.located.components.find((c) => c.role === role) ?? null) : null;
  const pick = (id: string, r?: string) => {
    store.select(r ? { kind: 'system', id, role: r } : { kind: 'system', id });
    setState('rest');
  };
  return (
    <div class="sim-system" data-open={component ? 'component' : 'lists'}>
      <aside class="sim-system-lists" aria-label={t.panels.system}>
        <h3 class="sim-system-head">{t.sy.packs}</h3>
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
              <li key={c.role}>
                <button type="button" class="sim-system-item" aria-current={c.role === role ? 'true' : undefined} onClick={() => pick(entry.key, c.role)}>
                  <span>{t.sy.roles[c.role]}</span>
                  <small>{typesText(c.deviceTypes)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section class="sim-system-view" aria-label={component ? t.sy.roles[component.role] : t.sy.preview}>
        {component ? (
          <>
            <div class="sim-system-viewbar">
              <button type="button" class="sim-link sim-system-back" onClick={() => pick(entry.key)}>
                {t.sy.back}
              </button>
              <div class="sim-segmented" role="tablist" aria-label={t.sy.statesLabel}>
                {statesOf(component).map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={state === s} onClick={() => setState(s)}>
                    {t.sy.states[s]}
                  </button>
                ))}
              </div>
            </div>
            <ComponentPreview ctx={ctx} entry={entry} component={component} state={state} />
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
function ComponentPreview({ ctx, entry, component, state }: { ctx: EditorContext; entry: PackEntry; component: Component; state: State }) {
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
    <div ref={box} class="sim-system-stage">
      <div
        class="sim-system-device"
        data-component={component.role}
        lang={locale}
        dir={directionOf(locale)}
        style={{
          ...fontVar(pack, locale),
          width: `${size.w}px`,
          height: full || band ? `${size.h}px` : undefined,
          background: packColor(pack, 'background', '#000'),
          color: packColor(pack, 'text', '#fff'),
          transform: `scale(${scale})`,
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

