// SPDX-License-Identifier: GPL-3.0-or-later
// The top bar's scenes and devices: the scene menu (board AT) with "Nueva
// escena", duplicate, rename and reorder, the scene's settings, "Añadir a
// esta escena" and delete to the trash; and "+ Dispositivo" (board AF).
import { useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { addToScene, createDevice, createScene, duplicate, move, moveToTrash, update, type Fiction, type Project, type Scene } from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { focusAfterModal, Modal, usePopover } from './popover.tsx';
import { useDeviceFields } from './DeviceFields.tsx';
import { systemChoices } from './systemModel.ts';
import { devicesScene, projectDialog } from './ProjectMenu.tsx';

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
          onSend={(sceneId) => {
            setOpen(false);
            // Sending is done in Dispositivos, opened on that scene (2026-12-28).
            devicesScene.value = sceneId;
            projectDialog.value = 'devices';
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

/**
 * "Escena activa" (board BB): what each scene's devices hold and the one they
 * play. With the clock running nothing is sent and the active scene stays.
 */
function ActiveScene({ ctx, onSend }: { ctx: EditorContext; onSend: (sceneId: string) => void }) {
  const { deliveries } = ctx;
  const project = ctx.store.project.value;
  const status = deliveries.sceneStatus.value;
  const active = deliveries.activeSceneId.value;
  const running = ctx.rehearsal.clock.value.running;
  const [warning, setWarning] = useState<string | null>(null);
  const names = (ids: string[]) => ids.map((id) => project.devices.find((d) => d.id === id)?.name ?? id);
  const activate = (sceneId: string, anyway = false) => {
    // Only a connected device can be sent the scene: one not connected is simulated in the editor (2026-12-28).
    const lacking = deliveries.lacking(sceneId).filter((d) => deliveries.sessionOf(d) !== null);
    if (!anyway && lacking.length > 0) return setWarning(sceneId);
    setWarning(null);
    // The editor's clock drives the active scene: it opens here too.
    if (deliveries.activate(sceneId)) ctx.store.setScene(sceneId);
  };
  const warned = warning ? project.scenes.find((s) => s.id === warning) : undefined;
  return (
    <section class="sim-active-scene" aria-labelledby="sim-active-scene">
      <h2 id="sim-active-scene" class="sim-menu-heading">
        {t.net.activeScene.heading}
      </h2>
      {running && (
        <p role="status" class="sim-notice sim-caution sim-why">
          <span>{t.net.send.clockRunning}</span>
          <button type="button" class="sim-button" onClick={() => ctx.rehearsal.pause()}>
            {t.operatorPanel.pause}
          </button>
        </p>
      )}
      <ul class="sim-active-list">
        {project.scenes.map((s) => {
          const st = status[s.id];
          const text =
            st?.sending != null ? t.net.activeScene.sending(st.sending) : st && st.held > 0 ? t.net.activeScene.held(st.held, st.of) : t.net.activeScene.missing;
          // With none active, the scene open here is only open: the devices follow none (2026-12-28).
          const openOnly = active === null && s.id === ctx.store.scene.value.id;
          return (
            <li key={s.id} class="sim-active-row" data-scene={s.id} data-active={s.id === active || undefined}>
              <span class="sim-active-name">
                <span>{s.name}</span>
                <small>
                  {s.id === active && <strong>{t.net.activeScene.active} · </strong>}
                  {openOnly && <span data-open-only>{t.net.activeScene.openOnly} · </span>}
                  {text}
                </small>
              </span>
              <button type="button" class="sim-button" disabled={running || s.id === active} onClick={() => activate(s.id)}>
                {t.net.activeScene.activate}
              </button>
              <button type="button" class="sim-button" disabled={running} onClick={() => onSend(s.id)}>
                {t.net.activeScene.send}
              </button>
            </li>
          );
        })}
      </ul>
      {warned && (
        <div role="alertdialog" aria-label={warned.name} class="sim-confirm">
          <p>{t.net.activeScene.lacks(names(deliveries.lacking(warned.id).filter((d) => deliveries.sessionOf(d) !== null)), warned.name)}</p>
          {deliveries.lacking(warned.id).some((d) => deliveries.sessionOf(d) === null) && (
            <p class="sim-muted-text">{t.net.activeScene.offlineSimulated(names(deliveries.lacking(warned.id).filter((d) => deliveries.sessionOf(d) === null)))}</p>
          )}
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button" disabled={running} onClick={() => activate(warned.id, true)}>
              {t.net.activeScene.activateAnyway}
            </button>
            <button
              type="button"
              class="sim-button sim-primary"
              disabled={running}
              onClick={() => {
                setWarning(null);
                onSend(warned.id);
              }}
            >
              {t.net.activeScene.sendNow}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function SceneList({ ctx, onClose, onDialog, onSend }: { ctx: EditorContext; onClose: () => void; onDialog: (d: Dialog) => void; onSend: (sceneId: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const [confirming, setConfirming] = useState(false);
  /** What waits on "Abrir igualmente": leaving the active scene takes the real devices in it back to 00:00. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const live = scene.id === ctx.deliveries.activeSceneId.value ? ctx.live.live.value.size : 0;
  const guard = (go: () => void) => (live > 0 ? setLeaving(() => go) : go());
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
                if (s.id === scene.id) return onClose();
                guard(() => {
                  store.setScene(s.id);
                  onClose();
                });
              }}
            >
              <span>{s.name}</span>
              <small>{t.sc.devicesCount(s.participants.length)}</small>
            </button>
          </li>
        ))}
      </ul>
      {leaving && (
        <div role="alertdialog" aria-label={t.sc.leaveLiveLabel} class="sim-confirm" data-leave-live>
          <p>{t.sc.leaveLive(live)}</p>
          <div class="sim-inspector-actions">
            <button type="button" class="sim-button" onClick={() => (setLeaving(null), leaving())}>
              {t.sc.leaveAnyway}
            </button>
            <button type="button" class="sim-button sim-primary" onClick={() => setLeaving(null)} ref={(b) => b?.focus()}>
              {t.sc.cancel}
            </button>
          </div>
        </div>
      )}
      <hr />
      <ActiveScene ctx={ctx} onSend={onSend} />
      <hr />
      <button type="button" class="sim-menu-item" onClick={() => guard(() => onDialog('new'))}>
        {t.sc.newScene}
      </button>
      <button type="button" class="sim-menu-item" onClick={() => guard(duplicateScene)}>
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
          {live > 0 && <p>{t.sc.leaveLive(live)}</p>}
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
export function freshFiction(): Fiction {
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

function AddDeviceDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const device = useDeviceFields(systemChoices(project));
  const [start, setStart] = useState('empty');
  const add = (e: Event) => {
    e.preventDefault();
    if (!device.valid) return;
    const id = store.ids.next();
    const system = device.system?.ref;
    if (store.apply(createDevice(project, { device: device.build(id), sceneId: scene.id, start: start === 'empty' ? 'empty' : { fromDeviceId: start }, firstScreenName: t.startMark, ...(system ? { system } : {}) }, store.ids))) store.setDevice(id);
    onClose();
  };
  return (
    <Modal label={t.sc.addDeviceHeading} onClose={onClose} wide>
      <form class="sim-modal-form sim-add-device" onSubmit={add}>
        <h2>{t.sc.addDeviceHeading}</h2>
        <div class="sim-add-device-body">
          <div>
            {device.fields}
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
          {device.preview}
        </div>
        <div class="sim-modal-actions">
          <button type="button" class="sim-button" onClick={onClose}>
            {t.sc.cancel}
          </button>
          <button type="submit" class="sim-button sim-primary" disabled={!device.valid}>
            {t.sc.addDeviceDo}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "+ Dispositivo" beside the device tabs (board C); on a phone it is in the scene menu. */
export function AddDeviceButton() {
  return (
    <button type="button" class="sim-device-tab sim-add-device-button" aria-haspopup="dialog" onClick={() => (addingDevice.value = true)}>
      {t.sc.addDevice}
    </button>
  );
}

/** Open from "+ Dispositivo": kept outside the button, which only exists in the wide layout, so the dialog outlives a switch to the phone's. */
const addingDevice = signal(false);

/** The dialog of "+ Dispositivo", drawn once by the editor's frame. Focus goes back to the button, or to the scene menu if the layout no longer has it. */
export function AddDeviceLayer({ ctx }: { ctx: EditorContext }) {
  if (!addingDevice.value) return null;
  return (
    <AddDeviceDialog
      ctx={ctx}
      onClose={() => {
        addingDevice.value = false;
        focusAfterModal(() => document.querySelector<HTMLElement>('.sim-add-device-button') ?? document.querySelector<HTMLElement>('.sim-scene-button'));
      }}
    />
  );
}
