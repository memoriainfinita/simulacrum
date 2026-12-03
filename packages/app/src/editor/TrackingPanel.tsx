// SPDX-License-Identifier: GPL-3.0-or-later
// Tracking mode of the device being edited (boards K and M5): on or off at
// the start of the simulation, the image (the generated cross markers or one
// of the library), how it fits, scale, margin, brightness and background, a
// preview at the device's proportions, and "Aplicar a" other devices. The
// operator turns it on and off live; the clean video never carries it.
import { useState } from 'preact/hooks';
import { applyTracking, defaultTracking, update, type Tracking } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { TrackingLayer } from '../actor/shoot.tsx';
import { useFileUrl } from './mediaView.tsx';
import type { EditorContext } from './panels.tsx';

const FITS: Tracking['fit'][] = ['cover', 'contain', 'stretch', 'tile'];

export function TrackingPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const device = project.devices.find((d) => d.id === store.deviceId.value);
  const [targets, setTargets] = useState<ReadonlySet<string>>(new Set());
  const image = device?.tracking?.imageMediaId ? project.media.find((m) => m.id === device.tracking!.imageMediaId) : undefined;
  const { url } = useFileUrl(ctx.files, image?.file ?? null);
  if (!device) return <p class="sim-empty">{t.trackingPanel.noDevice}</p>;
  const ref = { kind: 'device' as const, deviceId: device.id };
  const tracking = device.tracking;
  const set = (next: Partial<Tracking> | undefined) =>
    store.apply(update(store.project.peek(), ref, { tracking: next === undefined ? undefined : { ...(store.project.peek().devices.find((d) => d.id === device.id)?.tracking ?? defaultTracking()), ...next } }), undefined, { code: 'tracking', params: { name: device.name } });
  const others = scene.participants.flatMap((p) => project.devices.filter((d) => d.id === p.deviceId && d.id !== device.id));
  const percent = (label: string, value: number, min: number, max: number, onValue: (v: number) => void, title?: string) => (
    <label class="sim-field" title={title}>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={Math.round(value * 100)}
        onChange={(e) => {
          const v = Number(e.currentTarget.value);
          if (Number.isFinite(v)) onValue(Math.max(min, Math.min(max, Math.round(v))) / 100);
        }}
      />
    </label>
  );
  const { width: W, height: H } = device.profile;
  return (
    <form class="sim-inspector-form sim-tracking" aria-label={t.trackingPanel.preview(device.name)} onSubmit={(e) => e.preventDefault()}>
      <h2 class="sim-inspector-heading">{device.name}</h2>
      {!tracking ? (
        <button type="button" class="sim-button" onClick={() => set({})}>
          {t.trackingPanel.add}
        </button>
      ) : (
        <>
          <label class="sim-check" title={t.trackingPanel.enabledTip}>
            <input type="checkbox" checked={tracking.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
            {t.trackingPanel.enabled}
          </label>
          <div class="sim-tracking-preview" role="img" aria-label={t.trackingPanel.preview(device.name)} style={{ aspectRatio: `${W} / ${H}`, ...(W >= H ? { width: '100%' } : { height: '280px' }) }}>
            <TrackingLayer url={url} tracking={tracking} />
          </div>
          <label class="sim-field">
            <span>{t.trackingPanel.image}</span>
            <select
              value={tracking.imageMediaId ?? ''}
              onChange={(e) => {
                const id = e.currentTarget.value;
                const { imageMediaId: _, ...rest } = tracking;
                store.apply(update(store.project.peek(), ref, { tracking: id ? { ...rest, imageMediaId: id } : rest }), undefined, { code: 'tracking', params: { name: device.name } });
              }}
            >
              <option value="">{t.trackingPanel.markers}</option>
              {project.media
                .filter((m) => m.kind === 'image')
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          <fieldset class="sim-field sim-seg">
            <legend>{t.trackingPanel.fit}</legend>
            {FITS.map((f) => (
              <label key={f} class="sim-check">
                <input type="radio" name="sim-tracking-fit" checked={tracking.fit === f} onChange={() => set({ fit: f })} />
                {t.trackingPanel.fits[f]}
              </label>
            ))}
          </fieldset>
          <div class="sim-size-row">
            {percent(t.trackingPanel.scale, tracking.scale, 10, 400, (v) => set({ scale: v }))}
            {percent(t.trackingPanel.margin, tracking.margin, 0, 25, (v) => set({ margin: v }), t.trackingPanel.marginTip)}
          </div>
          <label class="sim-field">
            <span>{t.trackingPanel.brightness}</span>
            <input type="range" min={0} max={100} step={1} value={Math.round(tracking.brightness * 100)} onChange={(e) => set({ brightness: Number(e.currentTarget.value) / 100 })} />
          </label>
          <label class="sim-field">
            <span>{t.trackingPanel.background}</span>
            <input type="color" value={tracking.background} onChange={(e) => set({ background: e.currentTarget.value })} />
          </label>
          {others.length > 0 && (
            <fieldset class="sim-field">
              <legend>{t.trackingPanel.applyTo}</legend>
              {others.map((d) => (
                <label key={d.id} class="sim-check">
                  <input
                    type="checkbox"
                    checked={targets.has(d.id)}
                    onChange={(e) => {
                      const next = new Set(targets);
                      if (e.currentTarget.checked) next.add(d.id);
                      else next.delete(d.id);
                      setTargets(next);
                    }}
                  />
                  {d.name}
                </label>
              ))}
              <button
                type="button"
                class="sim-button"
                disabled={targets.size === 0}
                onClick={() => {
                  if (store.apply(applyTracking(store.project.peek(), device.id, [...targets]))) setTargets(new Set());
                }}
              >
                {t.trackingPanel.apply}
              </button>
            </fieldset>
          )}
        </>
      )}
    </form>
  );
}
