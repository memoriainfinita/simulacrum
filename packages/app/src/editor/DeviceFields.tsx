// SPDX-License-Identifier: GPL-3.0-or-later
// The fields of a device (board AF): name, type, resolution with its presets,
// touchscreen for a PC and the system pack. "Añadir dispositivo" and "Nuevo
// proyecto" (board O) share them.
import { useState } from 'preact/hooks';
import type { Device } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { choiceFor, type SystemChoice } from './systemModel.ts';

/** Resolutions offered per type (spec: PC and monitor 1920 × 1080, 2560 × 1440 and 1366 × 768). Width and height stay free. */
export const PRESETS: Record<Device['type'], { name: string; w: number; h: number }[]> = {
  phone: [
    { name: 'compact', w: 360, h: 800 },
    { name: 'standard', w: 390, h: 844 },
    { name: 'large', w: 412, h: 915 },
  ],
  tablet: [
    { name: 'compact', w: 768, h: 1024 },
    { name: 'standard', w: 800, h: 1280 },
    { name: 'large', w: 1024, h: 1366 },
  ],
  pc: [
    { name: 'fullHd', w: 1920, h: 1080 },
    { name: 'qhd', w: 2560, h: 1440 },
    { name: 'laptop', w: 1366, h: 768 },
  ],
  monitor: [
    { name: 'fullHd', w: 1920, h: 1080 },
    { name: 'qhd', w: 2560, h: 1440 },
    { name: 'laptop', w: 1366, h: 768 },
  ],
};

const TYPES: Device['type'][] = ['phone', 'tablet', 'pc', 'monitor'];

/** A new device with the settings the actor had before they could be changed. */
export function newDevice(id: string, name: string, type: Device['type'], width: number, height: number, systemId: string, touchscreen: boolean): Device {
  const handheld = type === 'phone' || type === 'tablet';
  return {
    id,
    name,
    type,
    touchscreen: handheld || touchscreen,
    profile: {
      width,
      height,
      orientation: width > height ? 'landscape' : 'portrait',
      safeArea: type === 'phone' ? { top: 47, right: 0, bottom: 34, left: 0 } : { top: 0, right: 0, bottom: 0, left: 0 },
      letterbox: 'black',
      systemId,
    },
    idleScreen: 'black',
    simulation: {
      hiddenGesture: { corner: handheld ? 'topRight' : 'topLeft', holdUs: 2_000_000, sizePx: 64, keys: type === 'pc' ? ['Control', 'Alt', 'Shift'] : [] },
      undefinedTap: type === 'monitor' ? 'none' : 'flash',
      flashUs: 120_000,
      scripted: true,
      scriptedTyping: 'letter',
      emulatedKeyboard: handheld,
      autoStartDelayUs: 0,
    },
  };
}

export interface DeviceFieldsState {
  /** Name, type, touchscreen, resolution and pack. */
  fields: preact.JSX.Element;
  /** The frame drawn at the resolution chosen. */
  preview: preact.JSX.Element;
  valid: boolean;
  /** The pack chosen: a built-in one the project does not refer to yet carries the `ref` to add. */
  system: SystemChoice | undefined;
  build(id: string): Device;
}

export function useDeviceFields(systems: readonly SystemChoice[], autofocus = true): DeviceFieldsState {
  const [type, setType] = useState<Device['type']>('phone');
  const [name, setName] = useState(t.sc.types.phone);
  const [named, setNamed] = useState(false);
  const [size, setSize] = useState({ w: 390, h: 844 });
  const [touch, setTouch] = useState(false);
  const [systemId, setSystemId] = useState(choiceFor(systems, 'phone')?.id ?? '');
  // Until the author picks a pack, it follows the type: one made for it.
  const [pickedSystem, setPickedSystem] = useState(false);
  const pickType = (next: Device['type']) => {
    setType(next);
    if (!pickedSystem) setSystemId(choiceFor(systems, next)?.id ?? '');
    const preset = PRESETS[next][next === 'phone' || next === 'tablet' ? 1 : 0]!;
    setSize({ w: preset.w, h: preset.h });
    if (!named) setName(t.sc.types[next]);
  };
  const landscape = size.w > size.h;
  const ratio = (() => {
    const g = (a: number, b: number): number => (b === 0 ? a : g(b, a % b));
    const k = g(Math.round(size.w), Math.round(size.h)) || 1;
    return `${Math.round(size.w) / k} : ${Math.round(size.h) / k}`;
  })();
  const fields = (
    <>
      <label class="sim-field">
        <span>{t.sc.name}</span>
        <input
          value={name}
          autofocus={autofocus}
          aria-invalid={name.trim() === ''}
          onInput={(e) => {
            setName((e.target as HTMLInputElement).value);
            setNamed(true);
          }}
        />
      </label>
      <fieldset class="sim-field sim-seg">
        <legend>{t.sc.type}</legend>
        {TYPES.map((x) => (
          <label key={x} class="sim-check">
            <input type="radio" name="sim-device-type" checked={type === x} onChange={() => pickType(x)} />
            {t.sc.types[x]}
          </label>
        ))}
      </fieldset>
      {type === 'pc' && (
        <label class="sim-check" title={t.sc.touchscreenHint}>
          <input type="checkbox" checked={touch} onChange={(e) => setTouch((e.target as HTMLInputElement).checked)} />
          {t.sc.touchscreen}
        </label>
      )}
      <fieldset class="sim-field">
        <legend>{t.sc.resolution}</legend>
        <div class="sim-presets">
          {PRESETS[type].map((p) => {
            const on = (size.w === p.w && size.h === p.h) || (size.w === p.h && size.h === p.w);
            return (
              <button key={p.name} type="button" class="sim-preset" aria-pressed={on} onClick={() => setSize(landscape ? { w: Math.max(p.w, p.h), h: Math.min(p.w, p.h) } : { w: p.w, h: p.h })}>
                <span>{t.sc.presets[p.name]}</span>
                <span class="sim-mono">
                  {p.w} × {p.h}
                </span>
              </button>
            );
          })}
        </div>
        <div class="sim-size-row">
          <label class="sim-field">
            <span>{t.sc.width}</span>
            <input type="number" min={1} value={size.w} onInput={(e) => setSize({ ...size, w: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <label class="sim-field">
            <span>{t.sc.height}</span>
            <input type="number" min={1} value={size.h} onInput={(e) => setSize({ ...size, h: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <button type="button" class="sim-button" aria-label={t.sc.rotate} title={t.sc.rotate} onClick={() => setSize({ w: size.h, h: size.w })}>
            {landscape ? t.sc.landscape : t.sc.portrait}
          </button>
        </div>
      </fieldset>
      <label class="sim-field" title={t.sc.packHint}>
        <span>{t.sc.pack}</span>
        <select
          value={systemId}
          onChange={(e) => {
            setSystemId((e.target as HTMLSelectElement).value);
            setPickedSystem(true);
          }}
        >
          {systems.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
  const preview = (
    <div class="sim-frame-preview" aria-hidden="true">
      <div class="sim-frame-box" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
        <span class="sim-mono">{ratio}</span>
      </div>
      <span class="sim-mono">
        {size.w} × {size.h}
      </span>
    </div>
  );
  return {
    fields,
    preview,
    valid: name.trim() !== '' && size.w > 0 && size.h > 0 && systemId !== '',
    system: systems.find((s) => s.id === systemId),
    build: (id) => newDevice(id, name.trim(), type, size.w, size.h, systemId, touch),
  };
}
