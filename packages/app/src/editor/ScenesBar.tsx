// SPDX-License-Identifier: GPL-3.0-or-later
// The top bar's scenes and devices: the scene menu (board AT) with "Nueva
// escena", duplicate, rename and reorder, the scene's settings, "Añadir a
// esta escena" and delete to the trash; "+ Dispositivo" (board AF); and the
// Project menu, which for now holds the trash (board BC).
import { useRef, useState } from 'preact/hooks';
import { addToScene, createDevice, createScene, duplicate, move, moveToTrash, update, type Device, type Fiction, type Project, type Scene } from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { Modal, usePopover } from './popover.tsx';
import { TrashDialog } from './TrashDialog.tsx';

type Dialog = 'new' | 'arrange' | 'addTo' | 'device' | null;

let gestures = 0;
const now = () => new Date().toISOString();

export function SceneMenu({ ctx }: { ctx: EditorContext }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = () => {
    setOpen(false);
    setDialog(null);
    button.current?.focus();
  };
  return (
    <>
      <button ref={button} type="button" class="sim-button sim-scene-button" aria-haspopup="dialog" aria-expanded={open} aria-label={t.sc.sceneMenu(ctx.store.scene.value.name)} onClick={() => setOpen(!open)}>
        {ctx.store.scene.value.name}
      </button>
      {open && (
        <SceneList
          ctx={ctx}
          onClose={back}
          onDialog={(d) => {
            setOpen(false);
            setDialog(d);
          }}
        />
      )}
      {dialog === 'new' && <NewSceneDialog ctx={ctx} onClose={back} />}
      {dialog === 'arrange' && <ArrangeDialog ctx={ctx} onClose={back} />}
      {dialog === 'addTo' && <AddToSceneDialog ctx={ctx} onClose={back} />}
      {dialog === 'device' && <AddDeviceDialog ctx={ctx} onClose={back} />}
    </>
  );
}

function SceneList({ ctx, onClose, onDialog }: { ctx: EditorContext; onClose: () => void; onDialog: (d: Dialog) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const [confirming, setConfirming] = useState(false);
  const outside = project.devices.filter((d) => !scene.participants.some((p) => p.deviceId === d.id));
  const only = project.scenes.length === 1;
  const duplicateScene = () => {
    const index = project.scenes.findIndex((s) => s.id === scene.id);
    const r = duplicate(project, { kind: 'scene', sceneId: scene.id }, store.ids);
    if (store.apply(r) && r.status === 'ok') store.setScene(r.change.project.scenes[index + 1]!.id);
    onClose();
  };
  const trash = () => {
    store.apply(moveToTrash(project, { kind: 'scene', sceneId: scene.id }, store.ids.next(), now()));
    onClose();
  };
  return (
    <div ref={ref} role="dialog" aria-label={t.sc.scenesHeading} class="sim-popover sim-scene-menu">
      <h2 class="sim-menu-heading">{t.sc.scenesHeading}</h2>
      <ul class="sim-scene-list">
        {project.scenes.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              class="sim-menu-item"
              aria-current={s.id === scene.id || undefined}
              onClick={() => {
                store.setScene(s.id);
                onClose();
              }}
            >
              <span>{s.name}</span>
              <small>{t.sc.devicesCount(s.participants.length)}</small>
            </button>
          </li>
        ))}
      </ul>
      <hr />
      <button type="button" class="sim-menu-item" onClick={() => onDialog('new')}>
        {t.sc.newScene}
      </button>
      <button type="button" class="sim-menu-item" onClick={duplicateScene}>
        {t.sc.duplicateScene}
      </button>
      <button type="button" class="sim-menu-item" onClick={() => onDialog('arrange')}>
        {t.sc.arrange}
      </button>
      <button
        type="button"
        class="sim-menu-item"
        onClick={() => {
          store.select({ kind: 'scene' });
          onClose();
        }}
      >
        {t.sc.settings}
      </button>
      <hr />
      <button type="button" class="sim-menu-item" onClick={() => onDialog('device')}>
        {t.sc.addDevice}
      </button>
      <button type="button" class="sim-menu-item" disabled={outside.length === 0} title={outside.length === 0 ? t.sc.allInScene : undefined} onClick={() => onDialog('addTo')}>
        {t.sc.addToScene}
      </button>
      <hr />
      <button type="button" class="sim-menu-item" disabled={only} title={only ? t.sc.deleteLast : undefined} aria-expanded={confirming} onClick={() => setConfirming(!confirming)}>
        <span>{t.sc.deleteScene}</span>
        <small>{t.sc.toTrash}</small>
      </button>
      {confirming && (
        <div role="alertdialog" aria-label={t.sc.deleteScene} class="sim-confirm">
          <p>{t.sc.deleteConfirm(scene.name)}</p>
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button sim-danger" onClick={trash} ref={(b) => b?.focus()}>
              {t.sc.deleteDo}
            </button>
            <button type="button" class="sim-button" onClick={() => setConfirming(false)}>
              {t.sc.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Today at noon, for a new fiction. */
function freshFiction(): Fiction {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return { mode: 'running', start: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T12:00:00`, battery: 80, signal: 4, wifi: 3, carrier: '' };
}

/** Scenes a device takes part in, to copy its flow from. */
const scenesOf = (project: Project, deviceId: string): Scene[] => project.scenes.filter((s) => s.participants.some((p) => p.deviceId === deviceId));

function NewSceneDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const current = store.scene.value;
  const [name, setName] = useState(t.sc.newSceneName(project.scenes.length + 1));
  const [flows, setFlows] = useState<Record<string, string | null>>(() => Object.fromEntries(project.devices.map((d) => [d.id, current.participants.some((p) => p.deviceId === d.id) ? 'empty' : null])));
  const [copyData, setCopyData] = useState<string | null>(current.id);
  const [fiction, setFiction] = useState<'copy' | 'new'>('copy');
  const create = (e: Event) => {
    e.preventDefault();
    if (name.trim() === '') return;
    const id = store.ids.next();
    const r = createScene(
      project,
      {
        id,
        name: name.trim(),
        locale: current.locale,
        fiction: fiction === 'copy' ? current.fiction : freshFiction(),
        flows: Object.entries(flows)
          .filter(([, from]) => from !== null)
          .map(([deviceId, from]) => ({ deviceId, from: from === 'empty' ? ('empty' as const) : { sceneId: from! } })),
        firstScreenName: t.startMark,
        ...(copyData === null ? {} : { copyVariablesFrom: copyData, copyMessagesFrom: copyData }),
      },
      store.ids,
    );
    if (store.apply(r)) store.setScene(id);
    onClose();
  };
  return (
    <Modal label={t.sc.newSceneHeading} onClose={onClose} wide>
      <form class="sim-modal-form" onSubmit={create}>
        <h2>{t.sc.newSceneHeading}</h2>
        <label class="sim-field">
          <span>{t.sc.name}</span>
          <input value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} aria-invalid={name.trim() === ''} autofocus />
        </label>
        <fieldset class="sim-field">
          <legend>{t.sc.participants}</legend>
          {project.devices.map((d) => {
            const from = flows[d.id] ?? null;
            const sources = scenesOf(project, d.id);
            return (
              <div key={d.id} class="sim-flow-row" data-device={d.id}>
                <label class="sim-check">
                  <input type="checkbox" checked={from !== null} onChange={(e) => setFlows({ ...flows, [d.id]: (e.target as HTMLInputElement).checked ? 'empty' : null })} />
                  {d.name}
                </label>
                <select aria-label={t.sc.flowOf(d.name)} disabled={from === null} value={from ?? 'empty'} onChange={(e) => setFlows({ ...flows, [d.id]: (e.target as HTMLSelectElement).value })}>
                  <option value="empty">{t.sc.emptyMap}</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t.sc.copyFrom(s.name)}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </fieldset>
        <div class="sim-flow-row">
          <label class="sim-check">
            <input type="checkbox" checked={copyData !== null} onChange={(e) => setCopyData((e.target as HTMLInputElement).checked ? current.id : null)} />
            {t.sc.copyData}
          </label>
          <select aria-label={t.sc.copyDataSource} disabled={copyData === null} value={copyData ?? current.id} onChange={(e) => setCopyData((e.target as HTMLSelectElement).value)}>
            {project.scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <fieldset class="sim-field sim-seg">
          <legend>{t.sc.fiction}</legend>
          <label class="sim-check">
            <input type="radio" name="sim-new-fiction" checked={fiction === 'copy'} onChange={() => setFiction('copy')} />
            {t.sc.copyFrom(current.name)}
          </label>
          <label class="sim-check">
            <input type="radio" name="sim-new-fiction" checked={fiction === 'new'} onChange={() => setFiction('new')} />
            {t.sc.fictionNew}
          </label>
        </fieldset>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={name.trim() === ''}>
            {t.sc.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "Renombrar y reordenar": names typed in place, order by dragging or with Alt+arrows. */
function ArrangeDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const scenes = store.project.value.scenes;
  const list = useRef<HTMLOListElement>(null);
  const gesture = useRef<string | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const reorder = (from: number, to: number) => {
    const s = scenes[from];
    if (!s || to === from || to < 0 || to >= scenes.length) return;
    store.apply(move(store.project.peek(), { kind: 'scene', sceneId: s.id }, to), undefined, { code: 'move', params: { kind: 'scene', name: s.name } });
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-scene="${CSS.escape(s.id)}"] input`)?.focus());
  };
  const indexAt = (y: number): number => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const i = rows.findIndex((r) => y < r.getBoundingClientRect().top + r.offsetHeight / 2);
    return i === -1 ? rows.length - 1 : i;
  };
  return (
    <Modal label={t.sc.arrangeHeading} onClose={onClose}>
      <div class="sim-modal-form">
        <h2>{t.sc.arrangeHeading}</h2>
        <ol ref={list} class="sim-arrange" title={scenes.length > 1 ? t.sc.arrangeHint : undefined} aria-describedby="sim-arrange-hint">
          {scenes.map((s, index) => (
            <li key={s.id} data-scene={s.id} class="sim-rule-row" data-drop={drag && drag.to === index && drag.from !== index ? (drag.from < index ? 'after' : 'before') : undefined}>
              {scenes.length > 1 && (
                <span
                  class="sim-rule-drag"
                  aria-hidden="true"
                  onPointerDown={(e) => {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    setDrag({ from: index, to: index });
                  }}
                  onPointerMove={(e) => drag && setDrag({ from: drag.from, to: indexAt(e.clientY) })}
                  onPointerUp={() => {
                    if (drag) reorder(drag.from, drag.to);
                    setDrag(null);
                  }}
                  onPointerCancel={() => setDrag(null)}
                >
                  ⋮⋮
                </span>
              )}
              <input
                aria-label={t.sc.sceneName(index + 1)}
                value={s.name}
                onFocus={() => (gesture.current = `scene-name-${++gestures}`)}
                onBlur={() => (gesture.current = null)}
                onInput={(e) => {
                  const value = (e.target as HTMLInputElement).value;
                  if (value.trim() !== '') store.apply(update(store.project.peek(), { kind: 'scene', sceneId: s.id }, { name: value }), gesture.current ?? undefined, { code: 'rename', params: { name: value } });
                }}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                  e.preventDefault();
                  reorder(index, index + (e.key === 'ArrowUp' ? -1 : 1));
                }}
              />
            </li>
          ))}
        </ol>
        <p id="sim-arrange-hint" class="sim-visually-hidden">
          {t.sc.arrangeHint}
        </p>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function AddToSceneDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const outside = project.devices.filter((d) => !scene.participants.some((p) => p.deviceId === d.id));
  const [deviceId, setDeviceId] = useState(outside[0]?.id ?? '');
  const [from, setFrom] = useState('empty');
  const sources = scenesOf(project, deviceId);
  const add = (e: Event) => {
    e.preventDefault();
    if (store.apply(addToScene(project, scene.id, deviceId, from === 'empty' ? 'empty' : { sceneId: from }, t.startMark, store.ids))) store.setDevice(deviceId);
    onClose();
  };
  return (
    <Modal label={t.sc.addToSceneHeading(scene.name)} onClose={onClose}>
      <form class="sim-modal-form" onSubmit={add}>
        <h2>{t.sc.addToSceneHeading(scene.name)}</h2>
        <label class="sim-field">
          <span>{t.sc.device}</span>
          <select
            value={deviceId}
            onChange={(e) => {
              setDeviceId((e.target as HTMLSelectElement).value);
              setFrom('empty');
            }}
          >
            {outside.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label class="sim-field">
          <span>{t.sc.startWith}</span>
          <select value={from} onChange={(e) => setFrom((e.target as HTMLSelectElement).value)}>
            <option value="empty">{t.sc.emptyMap}</option>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {t.sc.copyFrom(s.name)}
              </option>
            ))}
          </select>
        </label>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={deviceId === ''}>
            {t.sc.add}
          </button>
        </div>
      </form>
    </Modal>
  );
}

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

function AddDeviceDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const [type, setType] = useState<Device['type']>('phone');
  const [name, setName] = useState(t.sc.types.phone);
  const [named, setNamed] = useState(false);
  const [size, setSize] = useState({ w: 390, h: 844 });
  const [touch, setTouch] = useState(false);
  const [systemId, setSystemId] = useState(project.systems[0]?.id ?? '');
  const [start, setStart] = useState('empty');
  const pickType = (next: Device['type']) => {
    setType(next);
    const preset = PRESETS[next][next === 'phone' || next === 'tablet' ? 1 : 0]!;
    setSize({ w: preset.w, h: preset.h });
    if (!named) setName(t.sc.types[next]);
  };
  const landscape = size.w > size.h;
  const add = (e: Event) => {
    e.preventDefault();
    if (name.trim() === '' || !(size.w > 0 && size.h > 0) || systemId === '') return;
    const id = store.ids.next();
    const device = newDevice(id, name.trim(), type, size.w, size.h, systemId, touch);
    if (store.apply(createDevice(project, { device, sceneId: scene.id, start: start === 'empty' ? 'empty' : { fromDeviceId: start }, firstScreenName: t.startMark }, store.ids))) store.setDevice(id);
    onClose();
  };
  const ratio = (() => {
    const g = (a: number, b: number): number => (b === 0 ? a : g(b, a % b));
    const k = g(Math.round(size.w), Math.round(size.h)) || 1;
    return `${Math.round(size.w) / k} : ${Math.round(size.h) / k}`;
  })();
  return (
    <Modal label={t.sc.addDeviceHeading} onClose={onClose} wide>
      <form class="sim-modal-form sim-add-device" onSubmit={add}>
        <h2>{t.sc.addDeviceHeading}</h2>
        <div class="sim-add-device-body">
          <div>
            <label class="sim-field">
              <span>{t.sc.name}</span>
              <input
                value={name}
                autofocus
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
              <select value={systemId} onChange={(e) => setSystemId((e.target as HTMLSelectElement).value)}>
                {project.systems.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label class="sim-field">
              <span>{t.sc.startWith}</span>
              <select value={start} onChange={(e) => setStart((e.target as HTMLSelectElement).value)}>
                <option value="empty">{t.sc.emptyMap}</option>
                {project.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {t.sc.copyFrom(d.name)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div class="sim-frame-preview" aria-hidden="true">
            <div class="sim-frame-box" style={{ aspectRatio: `${size.w} / ${size.h}` }}>
              <span class="sim-mono">{ratio}</span>
            </div>
            <span class="sim-mono">
              {size.w} × {size.h}
            </span>
          </div>
        </div>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={name.trim() === '' || !(size.w > 0 && size.h > 0)}>
            {t.sc.addDeviceDo}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "+ Dispositivo" beside the device tabs (board C); on a phone it is in the scene menu. */
export function AddDeviceButton({ ctx }: { ctx: EditorContext }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" class="sim-device-tab sim-add-device-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t.sc.addDevice}
      </button>
      {open && (
        <AddDeviceDialog
          ctx={ctx}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** The Project menu: the trash for now; block 11 adds the rest. */
export function ProjectMenu({ ctx }: { ctx: EditorContext }) {
  const [open, setOpen] = useState(false);
  const [trash, setTrash] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const back = () => {
    setOpen(false);
    setTrash(false);
    button.current?.focus();
  };
  const count = ctx.store.project.value.trash.length;
  return (
    <>
      <button ref={button} type="button" class="sim-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t.sc.project}
      </button>
      {open && <ProjectPopover popoverRef={ref} count={count} onClose={back} onTrash={() => (setOpen(false), setTrash(true))} />}
      {trash && <TrashDialog ctx={ctx} onClose={back} />}
    </>
  );
}

function ProjectPopover({ popoverRef, count, onClose, onTrash }: { popoverRef: { current: HTMLDivElement | null }; count: number; onClose: () => void; onTrash: () => void }) {
  usePopover(popoverRef, onClose);
  return (
    <div ref={popoverRef} role="dialog" aria-label={t.sc.project} class="sim-popover sim-project-menu">
      <button type="button" class="sim-menu-item" onClick={onTrash}>
        <span>{t.sc.trash}</span>
        <small>{count > 0 ? String(count) : ''}</small>
      </button>
    </div>
  );
}
