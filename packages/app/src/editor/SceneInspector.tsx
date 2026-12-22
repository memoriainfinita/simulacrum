// SPDX-License-Identifier: GPL-3.0-or-later
// The scene's settings (board AM): name, language and region of the fiction,
// its time, network operator and system state, and what each device has of
// its own. The device's settings (boards AF, AY and AH): its profile, what it
// has of its own in this scene, the simulation settings its type uses, and
// taking it out of the scene or deleting it.
import { useRef, useState } from 'preact/hooks';
import {
  applyCalibration,
  eventOnDevice,
  profileFits,
  moveToTrash,
  removeFromScene,
  resizeDevice,
  rulesOf,
  setDeviceType,
  setSystemInitial,
  setDeviceSystem,
  update,
  type Device,
  type Fiction,
  type Participant,
  type Project,
  type SystemVariableId,
} from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { systemChoices } from './systemModel.ts';

let gestures = 0;
const now = () => new Date().toISOString();

/** Languages and regions offered for the fiction; one already set is always there. */
const LOCALES = ['es-ES', 'es-MX', 'es-AR', 'ca-ES', 'eu-ES', 'gl-ES', 'en-US', 'en-GB', 'fr-FR', 'de-DE', 'it-IT', 'pt-PT', 'pt-BR', 'nl-NL', 'pl-PL', 'ru-RU', 'tr-TR', 'ar-EG', 'he-IL', 'hi-IN', 'zh-CN', 'zh-TW', 'ja-JP', 'ko-KR'];

/** "español (España) · 24 h", in the language of the interface. */
export function localeLabel(code: string): string {
  let name = code;
  try {
    name = new Intl.DisplayNames([t.locale], { type: 'language' }).of(code) ?? code;
  } catch {
    // An unknown tag shows as it is.
  }
  let cycle = '';
  try {
    const hc = new Intl.DateTimeFormat(code, { hour: 'numeric' }).resolvedOptions().hourCycle;
    cycle = hc === 'h11' || hc === 'h12' ? ' · 12 h' : ' · 24 h';
  } catch {
    // Without a cycle the label is the name alone.
  }
  return name + cycle;
}

function LocaleSelect({ value, label, onChange, inherit }: { value: string | undefined; label: string; onChange: (v: string | undefined) => void; inherit?: string }) {
  const codes = [...new Set([...LOCALES, ...(value ? [value] : []), ...(inherit ? [inherit] : [])])];
  return (
    <label class="sim-field">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange((e.target as HTMLSelectElement).value || undefined)}>
        {inherit !== undefined && <option value="">{t.sc.sameAsScene(localeLabel(inherit))}</option>}
        {codes.map((c) => (
          <option key={c} value={c}>
            {localeLabel(c)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A text field whose typing is one step of the history while it keeps the focus. */
function TextField({ label, value, onValue, allowEmpty }: { label: string; value: string; onValue: (v: string, gesture: string | undefined) => void; allowEmpty?: boolean }) {
  const gesture = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label class="sim-field">
      <span>{label}</span>
      <input
        value={draft ?? value}
        aria-invalid={!allowEmpty && draft !== null && draft.trim() === ''}
        onFocus={() => (gesture.current = `field-${++gestures}`)}
        onBlur={() => {
          gesture.current = null;
          setDraft(null);
        }}
        onInput={(e) => {
          const v = (e.target as HTMLInputElement).value;
          setDraft(v);
          if (allowEmpty || v.trim() !== '') onValue(v, gesture.current ?? undefined);
        }}
      />
    </label>
  );
}

const SYSTEM: { id: SystemVariableId; field: 'battery' | 'signal' | 'wifi'; max: number }[] = [
  { id: 'system:battery', field: 'battery', max: 100 },
  { id: 'system:signal', field: 'signal', max: 4 },
  { id: 'system:wifi', field: 'wifi', max: 3 },
];

export function SceneInspector({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const ref = { kind: 'scene' as const, sceneId: scene.id };
  const fiction = scene.fiction;
  const setFiction = (next: Partial<Fiction>, gesture?: string) => store.apply(update(store.project.peek(), ref, { fiction: { ...store.scene.peek().fiction, ...next } }), gesture, { code: 'fiction', params: { name: scene.name } });
  const [date, time] = fiction.start.split('T') as [string, string];
  return (
    <form class="sim-inspector-form" aria-label={`${t.sc.sceneHeading}: ${scene.name}`} onSubmit={(e) => e.preventDefault()}>
      <h2 class="sim-inspector-heading">{t.sc.sceneHeading}</h2>
      <TextField label={t.sc.name} value={scene.name} onValue={(v, g) => store.apply(update(store.project.peek(), ref, { name: v }), g, { code: 'rename', params: { name: v } })} />
      <LocaleSelect label={t.sc.locale} value={scene.locale} onChange={(v) => v && store.apply(update(store.project.peek(), ref, { locale: v }), undefined, { code: 'sceneLocale', params: { name: scene.name } })} />
      <fieldset class="sim-field sim-seg">
        <legend>{t.sc.time}</legend>
        <label class="sim-check">
          <input type="radio" name="sim-fiction-mode" checked={fiction.mode === 'fixed'} onChange={() => setFiction({ mode: 'fixed' })} />
          {t.sc.fixed}
        </label>
        <label class="sim-check">
          <input type="radio" name="sim-fiction-mode" checked={fiction.mode === 'running'} onChange={() => setFiction({ mode: 'running' })} />
          {t.sc.running}
        </label>
      </fieldset>
      <div class="sim-size-row">
        <label class="sim-field">
          <span>{t.sc.startTime}</span>
          <input type="time" step={1} value={time} onChange={(e) => (e.target as HTMLInputElement).value && setFiction({ start: `${date}T${((e.target as HTMLInputElement).value + ':00').slice(0, 8)}` })} />
        </label>
        <label class="sim-field">
          <span>{t.sc.date}</span>
          <input type="date" value={date} onChange={(e) => (e.target as HTMLInputElement).value && setFiction({ start: `${(e.target as HTMLInputElement).value}T${time}` })} />
        </label>
      </div>
      <TextField label={t.sc.carrier} value={fiction.carrier} allowEmpty onValue={(v, g) => setFiction({ carrier: v }, g)} />
      <fieldset class="sim-field" title={t.sc.systemStateHint}>
        <legend>{t.sc.systemState}</legend>
        <div class="sim-size-row">
          {SYSTEM.map((s) => (
            <label key={s.id} class="sim-field">
              <span>{t.sc.system[s.field]}</span>
              <input
                type="number"
                min={0}
                max={s.max}
                value={fiction[s.field]}
                onChange={(e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  if (Number.isFinite(v)) store.apply(setSystemInitial(store.project.peek(), scene.id, s.id, Math.max(0, Math.min(s.max, Math.round(v)))));
                }}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <section class="sim-rules" aria-label={t.sc.perDevice}>
        <h3>{t.sc.perDevice}</h3>
        <ul class="sim-per-device">
          {scene.participants.map((p) => {
            const d = project.devices.find((x) => x.id === p.deviceId);
            if (!d) return null;
            return (
              <li key={p.deviceId}>
                <button
                  type="button"
                  class="sim-link"
                  onClick={() => {
                    store.setDevice(d.id);
                    store.select({ kind: 'device' });
                  }}
                >
                  {d.name}
                </button>
                <span class="sim-hint">{ownSummary(p, d, scene.locale)}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <SlateFields ctx={ctx} />
    </form>
  );
}

const SLATE_DURATIONS = [250_000, 500_000, 1_000_000] as const;

/** The scene's slate (board AP): on or off, length, where, the corner size and the devices that draw it. */
function SlateFields({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const slate = scene.slate;
  const ref = { kind: 'scene' as const, sceneId: scene.id };
  const set = (next: Partial<typeof slate>) => store.apply(update(store.project.peek(), ref, { slate: { ...store.scene.peek().slate, ...next } }), undefined, { code: 'slate', params: { name: scene.name } });
  const devices = scene.participants.flatMap((p) => project.devices.filter((d) => d.id === p.deviceId));
  return (
    <section class="sim-rules" aria-label={t.sc.slate.heading} data-slate-fields>
      <h3>{t.sc.slate.heading}</h3>
      <label class="sim-check" title={t.sc.slate.enabledTip}>
        <input type="checkbox" checked={slate.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
        {t.sc.slate.enabled}
      </label>
      <fieldset class="sim-field sim-seg" disabled={!slate.enabled}>
        <legend>{t.sc.slate.duration}</legend>
        {SLATE_DURATIONS.map((us) => (
          <label key={us} class="sim-check">
            <input type="radio" name="sim-slate-duration" checked={slate.durationUs === us} onChange={() => set({ durationUs: us })} />
            {t.sc.slate.seconds((us / 1_000_000).toLocaleString(t.locale))}
          </label>
        ))}
      </fieldset>
      <fieldset class="sim-field sim-seg" disabled={!slate.enabled}>
        <legend>{t.sc.slate.where}</legend>
        <label class="sim-check">
          <input type="radio" name="sim-slate-layout" checked={slate.layout === 'full'} onChange={() => set({ layout: 'full' })} />
          {t.sc.slate.full}
        </label>
        <label class="sim-check">
          <input type="radio" name="sim-slate-layout" checked={slate.layout === 'corner'} onChange={() => set({ layout: 'corner' })} />
          {t.sc.slate.corner}
        </label>
      </fieldset>
      {slate.layout === 'corner' && (
        <label class="sim-field" title={t.sc.slate.sizeTip}>
          <span>{t.sc.slate.size}</span>
          <input
            type="number"
            min={15}
            max={100}
            step={1}
            disabled={!slate.enabled}
            value={Math.round(slate.size * 100)}
            onChange={(e) => {
              const v = Number(e.currentTarget.value);
              if (Number.isFinite(v)) set({ size: Math.max(15, Math.min(100, Math.round(v))) / 100 });
            }}
          />
        </label>
      )}
      <fieldset class="sim-field" disabled={!slate.enabled}>
        <legend>{t.sc.slate.devices}</legend>
        {devices.map((d) => (
          <label key={d.id} class="sim-check" title={d.type === 'pc' ? t.sc.slate.pcTip : undefined}>
            <input
              type="checkbox"
              checked={slate.deviceIds.includes(d.id)}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                const ids = store.scene.peek().slate.deviceIds.filter((x) => x !== d.id);
                set({ deviceIds: on ? devices.map((x) => x.id).filter((x) => x === d.id || ids.includes(x)) : ids });
              }}
            />
            {d.name}
          </label>
        ))}
      </fieldset>
      {slate.enabled && slate.deviceIds.length === 0 && (
        <p class="sim-warn" role="status">
          {t.sc.slate.none}
        </p>
      )}
    </section>
  );
}

function ownSummary(p: Participant, d: Device, sceneLocale: string): string {
  const parts: string[] = [];
  if (p.locale && p.locale !== sceneLocale) parts.push(localeLabel(p.locale));
  for (const s of SYSTEM) {
    const v = p.system?.[s.field];
    if (v !== undefined) parts.push(`${t.sc.system[s.field]} ${s.field === 'battery' ? `${v} %` : v}`);
  }
  if (parts.length > 0) return parts.join(' · ');
  return d.type === 'monitor' ? t.sc.noStatusBar : t.sc.asScene;
}

/** Rules of the device, in every scene, that work now and would not with another type. */
export function rulesLost(project: Project, device: Device, next: Pick<Device, 'type' | 'touchscreen'>): number {
  let n = 0;
  for (const scene of project.scenes) {
    const p = scene.participants.find((x) => x.deviceId === device.id);
    if (!p) continue;
    for (const { rule } of rulesOf(p)) if (eventOnDevice(rule.event.type, device) && !eventOnDevice(rule.event.type, next)) n++;
  }
  return n;
}

const CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;

export function DeviceSettings({ ctx, participant, device }: { ctx: EditorContext; participant: Participant; device: Device }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const ref = { kind: 'device' as const, deviceId: device.id };
  const setDevice = (fields: Partial<Device>, code = 'deviceSettings', gesture?: string) => store.apply(update(store.project.peek(), ref, fields), gesture, { code, params: { name: device.name } });
  const setSim = (fields: Partial<Device['simulation']>) => setDevice({ simulation: { ...store.project.peek().devices.find((d) => d.id === device.id)!.simulation, ...fields } });
  const setProfile = (fields: Partial<Device['profile']>) => setDevice({ profile: { ...store.project.peek().devices.find((d) => d.id === device.id)!.profile, ...fields } });
  const pref = { kind: 'participant' as const, sceneId: scene.id, deviceId: device.id };
  const setOwn = (fields: Record<string, unknown>) => store.apply(update(store.project.peek(), pref, fields), undefined, { code: 'deviceInScene', params: { name: device.name } });
  const [fit, setFit] = useState(true);
  const choices = systemChoices(project);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [typeAsk, setTypeAsk] = useState<{ type: Device['type']; touchscreen: boolean; lost: number } | null>(null);
  const [confirm, setConfirm] = useState<'remove' | 'delete' | null>(null);
  const handheld = device.type === 'phone' || device.type === 'tablet';
  const sim = device.simulation;
  const scenesIn = project.scenes.filter((s) => s.participants.some((p) => p.deviceId === device.id)).length;
  const scriptFields = participant.screens.flatMap((s) => s.elements.filter((e) => e.type === 'field' && e.script !== '').map((e) => ({ screen: s, element: e })));

  const changeType = (type: Device['type'], touchscreen: boolean) => {
    const lost = rulesLost(project, device, { type, touchscreen });
    if (lost > 0) setTypeAsk({ type, touchscreen, lost });
    else applyType(type, touchscreen);
  };
  const applyType = (type: Device['type'], touchscreen: boolean) => {
    store.apply(setDeviceType(store.project.peek(), device.id, type, touchscreen));
    setTypeAsk(null);
  };
  const applySize = (w: number, h: number) => {
    setSize(null);
    if (!(w > 0 && h > 0) || (w === device.profile.width && h === device.profile.height)) return;
    store.apply(resizeDevice(store.project.peek(), device.id, { width: w, height: h, orientation: w > h ? 'landscape' : 'portrait' }, fit));
  };
  const shown = size ?? { w: device.profile.width, h: device.profile.height };
  return (
    <>
      <section class="sim-inspector-section" aria-label={t.sc.profile}>
        <h3>{t.sc.profile}</h3>
        <TextField label={t.sc.name} value={device.name} onValue={(v, g) => setDevice({ name: v }, 'rename', g)} />
        <fieldset class="sim-field sim-seg">
          <legend>{t.sc.type}</legend>
          {(['phone', 'tablet', 'pc', 'monitor'] as const).map((x) => (
            <label key={x} class="sim-check">
              <input type="radio" name="sim-device-type-edit" checked={device.type === x} onChange={() => changeType(x, device.touchscreen)} />
              {t.sc.types[x]}
            </label>
          ))}
        </fieldset>
        {device.type === 'pc' && (
          <label class="sim-check" title={t.sc.touchscreenHint}>
            <input type="checkbox" checked={device.touchscreen} onChange={(e) => changeType('pc', (e.target as HTMLInputElement).checked)} />
            {t.sc.touchscreen}
          </label>
        )}
        {typeAsk && (
          <div role="alertdialog" aria-label={t.sc.type} class="sim-confirm">
            <p>{t.sc.typeLoses(typeAsk.lost)}</p>
            <div class="sim-inspector-actions">
              <button type="button" class="sim-button sim-danger" ref={(b) => b?.focus()} onClick={() => applyType(typeAsk.type, typeAsk.touchscreen)}>
                {t.sc.changeType}
              </button>
              <button type="button" class="sim-button" onClick={() => setTypeAsk(null)}>
                {t.sc.cancel}
              </button>
            </div>
          </div>
        )}
        <form
          class="sim-size-row"
          aria-label={t.sc.resolution}
          onSubmit={(e) => {
            e.preventDefault();
            applySize(shown.w, shown.h);
          }}
        >
          <label class="sim-field">
            <span>{t.sc.width}</span>
            <input type="number" min={1} value={shown.w} onInput={(e) => setSize({ ...shown, w: Number((e.target as HTMLInputElement).value) })} onBlur={() => size && applySize(size.w, size.h)} />
          </label>
          <label class="sim-field">
            <span>{t.sc.height}</span>
            <input type="number" min={1} value={shown.h} onInput={(e) => setSize({ ...shown, h: Number((e.target as HTMLInputElement).value) })} onBlur={() => size && applySize(size.w, size.h)} />
          </label>
          <button type="button" class="sim-button" title={t.sc.rotate} aria-label={t.sc.rotate} onClick={() => applySize(device.profile.height, device.profile.width)}>
            {device.profile.orientation === 'landscape' ? t.sc.landscape : t.sc.portrait}
          </button>
        </form>
        <label class="sim-check">
          <input type="checkbox" checked={fit} onChange={(e) => setFit((e.target as HTMLInputElement).checked)} />
          {t.sc.fitElements}
        </label>
        <fieldset class="sim-field" title={t.sc.safeAreaHint}>
          <legend>{t.sc.safeArea}</legend>
          <div class="sim-size-row">
            {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
              <label key={side} class="sim-field">
                <span>{t.sc.sides[side]}</span>
                <input
                  type="number"
                  min={0}
                  value={device.profile.safeArea[side]}
                  onChange={(e) => {
                    const v = Number((e.target as HTMLInputElement).value);
                    if (Number.isFinite(v) && v >= 0) setProfile({ safeArea: { ...device.profile.safeArea, [side]: v } });
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset class="sim-field" data-cutout-field>
          <legend>{t.sc.cutout.title}</legend>
          {device.cutout ? (
            <>
              <p class="sim-hint">{t.sc.cutout.measured(device.cutout)}</p>
              <button type="button" class="sim-button" onClick={() => store.apply(update(store.project.peek(), { kind: 'device', deviceId: device.id }, { cutout: undefined }), undefined, { code: 'cutout', params: { name: device.name } })}>
                {t.sc.cutout.remove}
              </button>
            </>
          ) : (
            <p class="sim-hint">{t.sc.cutout.none}</p>
          )}
          <label class="sim-check" title={t.sc.cutout.fitHint}>
            <input type="checkbox" checked={device.profile.fitSafeArea === true} onChange={(e) => {
                // Off is the default: the field goes away rather than staying false.
                const { fitSafeArea: _, ...rest } = store.project.peek().devices.find((d) => d.id === device.id)!.profile;
                setDevice({ profile: (e.target as HTMLInputElement).checked ? { ...rest, fitSafeArea: true } : rest });
              }} />
            {t.sc.cutout.fit}
          </label>
        </fieldset>
        <label class="sim-field">
          <span>{t.sc.letterbox}</span>
          <select value={device.profile.letterbox} onChange={(e) => setProfile({ letterbox: (e.target as HTMLSelectElement).value as Device['profile']['letterbox'] })}>
            <option value="black">{t.sc.letterboxBlack}</option>
            <option value="system">{t.sc.letterboxSystem}</option>
          </select>
        </label>
        <label class="sim-field" title={t.sc.packHint}>
          <span>{t.sc.pack}</span>
          <select
            value={device.profile.systemId}
            onChange={(e) => {
              const id = (e.target as HTMLSelectElement).value;
              store.apply(setDeviceSystem(store.project.peek(), device.id, id, choices.find((c) => c.id === id)?.ref), undefined, { code: 'deviceSettings', params: { name: device.name } });
            }}
          >
            {!choices.some((c) => c.id === device.profile.systemId) && <option value={device.profile.systemId}>{t.sc.packGone}</option>}
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label class="sim-field">
          <span>{t.sc.idle}</span>
          <select value={device.idleScreen} onChange={(e) => setDevice({ idleScreen: (e.target as HTMLSelectElement).value as Device['idleScreen'] })}>
            <option value="black">{t.sc.idleBlack}</option>
            <option value="lock">{t.sc.idleLock}</option>
          </select>
        </label>
      </section>

      <section class="sim-inspector-section" aria-label={t.sc.inThisScene}>
        <h3>{t.sc.inThisScene}</h3>
        <LocaleSelect label={t.sc.locale} value={participant.locale} inherit={scene.locale} onChange={(v) => setOwn({ locale: v })} />
        {device.type !== 'monitor' && (
          <fieldset class="sim-field" title={t.sc.systemStateHint}>
            <legend>{t.sc.ownSystem}</legend>
            {SYSTEM.map((s) => {
              const own = participant.system?.[s.field];
              return (
                <div key={s.id} class="sim-flow-row">
                  <label class="sim-check">
                    <input
                      type="checkbox"
                      checked={own !== undefined}
                      onChange={(e) => {
                        const next = { ...participant.system };
                        if ((e.target as HTMLInputElement).checked) next[s.field] = scene.fiction[s.field];
                        else delete next[s.field];
                        setOwn({ system: Object.keys(next).length > 0 ? next : undefined });
                      }}
                    />
                    {t.sc.system[s.field]}
                  </label>
                  <input
                    type="number"
                    aria-label={t.sc.ownValue(t.sc.system[s.field])}
                    min={0}
                    max={s.max}
                    disabled={own === undefined}
                    value={own ?? scene.fiction[s.field]}
                    onChange={(e) => {
                      const v = Number((e.target as HTMLInputElement).value);
                      if (Number.isFinite(v)) setOwn({ system: { ...participant.system, [s.field]: Math.max(0, Math.min(s.max, Math.round(v))) } });
                    }}
                  />
                </div>
              );
            })}
          </fieldset>
        )}
      </section>

      {device.type !== 'monitor' && (
        <section class="sim-inspector-section" aria-label={t.sc.simulation}>
          <h3>{t.sc.simulation}</h3>
          <fieldset class="sim-field" title={t.sc.gestureHint}>
            <legend>{t.sc.gesture}</legend>
            {device.type === 'pc' ? (
              <TextField
                label={t.sc.keys}
                value={sim.hiddenGesture.keys.join(' ')}
                onValue={(v) => {
                  const keys = v.split(/[\s+]+/).filter((k) => k !== '');
                  if (keys.length > 0) setSim({ hiddenGesture: { ...sim.hiddenGesture, keys } });
                }}
              />
            ) : (
              <>
                <label class="sim-field">
                  <span>{t.sc.corner}</span>
                  <select value={sim.hiddenGesture.corner} onChange={(e) => setSim({ hiddenGesture: { ...sim.hiddenGesture, corner: (e.target as HTMLSelectElement).value as (typeof CORNERS)[number] } })}>
                    {CORNERS.map((c) => (
                      <option key={c} value={c}>
                        {t.sc.corners[c]}
                      </option>
                    ))}
                  </select>
                </label>
                <label class="sim-field">
                  <span>{t.sc.zone}</span>
                  <input type="number" min={24} max={200} value={sim.hiddenGesture.sizePx} onChange={(e) => {
                    const v = Number((e.target as HTMLInputElement).value);
                    if (v >= 24 && v <= 200) setSim({ hiddenGesture: { ...sim.hiddenGesture, sizePx: v } });
                  }} />
                </label>
              </>
            )}
            <label class="sim-field">
              <span>{t.sc.hold}</span>
              <input type="number" min={0.5} max={10} step={0.1} value={sim.hiddenGesture.holdUs / 1_000_000} onChange={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                if (v >= 0.5 && v <= 10) setSim({ hiddenGesture: { ...sim.hiddenGesture, holdUs: Math.round(v * 1_000_000) } });
              }} />
            </label>
          </fieldset>
          <fieldset class="sim-field sim-seg">
            <legend>{t.sc.undefinedTap}</legend>
            {(['none', 'flash', 'vibrate'] as const).filter((x) => x !== 'vibrate' || handheld).map((x) => (
              <label key={x} class="sim-check">
                <input type="radio" name="sim-undefined-tap" checked={sim.undefinedTap === x} onChange={() => setSim({ undefinedTap: x })} />
                {t.sc.tapResponse[x]}
              </label>
            ))}
          </fieldset>
          <label class="sim-field">
            <span>{t.sc.flashLength}</span>
            <input type="number" min={40} max={1000} step={10} value={sim.flashUs / 1000} onChange={(e) => {
              const v = Number((e.target as HTMLInputElement).value);
              if (v >= 40 && v <= 1000) setSim({ flashUs: Math.round(v * 1000) });
            }} />
          </label>
          <label class="sim-field">
            <span>{t.sc.withoutOperator}</span>
            <input type="number" min={0} max={60} step={0.1} value={sim.autoStartDelayUs / 1_000_000} onChange={(e) => {
              const v = Number((e.target as HTMLInputElement).value);
              if (v >= 0 && v <= 60) setSim({ autoStartDelayUs: Math.round(v * 1_000_000) });
            }} />
          </label>
          <fieldset class="sim-field">
            <legend>{t.sc.scripted}</legend>
            <label class="sim-check" title={t.sc.scriptedHint}>
              <input type="checkbox" checked={sim.scripted} onChange={(e) => setSim({ scripted: (e.target as HTMLInputElement).checked })} />
              {t.sc.scriptedOn}
            </label>
            <div class="sim-seg" role="radiogroup" aria-label={t.sc.scripted}>
              {(['letter', 'word'] as const).map((x) => (
                <label key={x} class="sim-check">
                  <input type="radio" name="sim-scripted-typing" disabled={!sim.scripted} checked={sim.scriptedTyping === x} onChange={() => setSim({ scriptedTyping: x })} />
                  {t.sc.typing[x]}
                </label>
              ))}
            </div>
            {scriptFields.length > 0 && (
              <ul class="sim-per-device">
                {scriptFields.map(({ screen, element }) => (
                  <li key={element.id}>
                    <button type="button" class="sim-link" onClick={() => store.select({ kind: 'element', screenId: screen.id, elementId: element.id })}>
                      {screen.name} · {element.name ?? t.sc.field}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {handheld && (
              <label class="sim-check">
                <input type="checkbox" checked={sim.emulatedKeyboard} onChange={(e) => setSim({ emulatedKeyboard: (e.target as HTMLInputElement).checked })} />
                {t.sc.emulatedKeyboard}
              </label>
            )}
          </fieldset>
        </section>
      )}
      <CalibrationFields ctx={ctx} device={device} />

      <div class="sim-inspector-actions">
        <button type="button" class="sim-button" aria-expanded={confirm === 'remove'} onClick={() => setConfirm(confirm === 'remove' ? null : 'remove')}>
          {t.sc.removeFromScene}
        </button>
        <button type="button" class="sim-button" aria-expanded={confirm === 'delete'} onClick={() => setConfirm(confirm === 'delete' ? null : 'delete')}>
          {t.sc.deleteDevice}
        </button>
      </div>
      {confirm && (
        <div role="alertdialog" aria-label={confirm === 'remove' ? t.sc.removeFromScene : t.sc.deleteDevice} class="sim-confirm">
          <p>{confirm === 'remove' ? t.sc.removeConfirm(device.name, scene.name) : t.sc.deleteDeviceConfirm(device.name, scenesIn)}</p>
          <div class="sim-inspector-actions">
            <button
              type="button"
              class="sim-button sim-danger"
              ref={(b) => b?.focus()}
              onClick={() => {
                const p = store.project.peek();
                const r = confirm === 'remove' ? removeFromScene(p, scene.id, device.id, store.ids.next(), now()) : moveToTrash(p, { kind: 'device', deviceId: device.id }, store.ids.next(), now());
                setConfirm(null);
                store.apply(r);
              }}
            >
              {t.sc.toTrashDo}
            </button>
            <button type="button" class="sim-button" onClick={() => setConfirm(null)}>
              {t.sc.cancel}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * The device's calibration profile (boards AK and M5): what it was made on and
 * what it corrects, "Aplicar a otro dispositivo" with a warning when the
 * screen differs, and taking it away. The profile itself is measured on the
 * device, with "Calibrar" in Preparar or in the operator's panel.
 */
function CalibrationFields({ ctx, device }: { ctx: EditorContext; device: Device }) {
  const { store } = ctx;
  const [target, setTarget] = useState('');
  const profile = device.calibration;
  const others = store.project.value.devices.filter((d) => d.id !== device.id);
  const chosen = others.find((d) => d.id === target);
  const mismatch = profile && chosen ? !profileFits(profile, chosen) : false;
  return (
    <section class="sim-rules" aria-label={t.sc.calibration.heading} data-calibration-fields>
      <h3>{t.sc.calibration.heading}</h3>
      {!profile ? (
        <p class="sim-hint">{t.sc.calibration.none}</p>
      ) : (
        <>
          <dl class="sim-kv">
            <dt>{t.calib.screen}</dt>
            <dd>{t.calib.screenValue(t.sc.types[profile.screen.type], profile.screen.width, profile.screen.height)}</dd>
            <dt>{t.calib.hz}</dt>
            <dd>{t.calib.hzValue(profile.screen.refreshHz)}</dd>
            <dt>{t.calib.dropped}</dt>
            <dd>{t.calib.droppedValue(profile.frames.dropped, profile.frames.total)}</dd>
            <dt>{t.calib.flicker}</dt>
            <dd>{profile.flicker ? `${t.calib.results[profile.flicker.result]} · ${t.calib.shutterValue(profile.flicker.shutter)}` : t.calib.notTested}</dd>
            <dt>{t.calib.temperature}</dt>
            <dd>{t.calib.kelvin(profile.colorTemperatureK)}</dd>
            <dt>{t.calib.brightness}</dt>
            <dd>{t.calib.percent(Math.round(profile.brightness * 100))}</dd>
          </dl>
          {others.length > 0 && (
            <div class="sim-size-row">
              <label class="sim-field">
                <span>{t.sc.calibration.applyTo}</span>
                <select value={target} onChange={(e) => setTarget(e.currentTarget.value)}>
                  <option value="" />
                  {others.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                class="sim-button"
                disabled={!chosen}
                onClick={() => {
                  if (chosen && store.apply(applyCalibration(store.project.peek(), profile, [chosen.id]))) setTarget('');
                }}
              >
                {t.sc.calibration.apply}
              </button>
            </div>
          )}
          {mismatch && chosen && (
            <p class="sim-warn" role="status">
              {t.sc.calibration.mismatch(chosen.name)}
            </p>
          )}
          <button type="button" class="sim-button" onClick={() => store.apply(update(store.project.peek(), { kind: 'device', deviceId: device.id }, { calibration: undefined }), undefined, { code: 'calibration', params: { name: device.name } })}>
            {t.sc.calibration.remove}
          </button>
        </>
      )}
    </section>
  );
}
