// SPDX-License-Identifier: GPL-3.0-or-later
// "Dispositivos" (2026-12-28): pairing, sending, activating and entering in one
// place. Above, the scene the devices are to play and whether it is the active
// one; then pairing in numbered steps; then one row per device of that scene
// with where it stands (not linked and simulated in the editor, linked without
// the scene, holding it, doing its checks, ready, in the simulation) and its
// next step as a button. Nothing travels until the operator asks: "Enviar" on a
// row, or "Enviar a todos". Nothing is sent, and the active scene stays, with
// the clock running (spec, 2026-11-08). Replaces "Emparejar dispositivos" and
// "Enviar a dispositivos" (board L).
import { useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { centralNet } from '../net/central.ts';
import { sceneDevices, sliceSummary, type Deliveries } from '../net/delivery.ts';
import { formatBytes } from './dataModel.ts';
import type { EditorContext } from './panels.tsx';
import { Modal } from './popover.tsx';
import { PairSteps, rePairing } from './PairDialog.tsx';

type Chip = keyof typeof t.net.send.chips;

/** How a device stands for the chosen scenes, as far as sending goes. */
export function deviceChip(deliveries: Deliveries, deviceId: string, sceneIds: readonly string[]): { chip: Chip; pct?: number } {
  const session = deliveries.sessionOf(deviceId);
  if (!session) return { chip: 'offline' };
  if (session.compat.value?.status === 'remoteMustUpdate') return { chip: 'incompatible' };
  const st = deliveries.state.value[deviceId];
  if (st?.status === 'sending') return { chip: 'offering', pct: st.total > 0 ? Math.floor((st.sent / st.total) * 100) : 0 };
  if (st?.status === 'offering') return { chip: 'offering' };
  const holds = sceneIds.filter((s) => sceneDevices(deliveries.projectNow(), s).includes(deviceId)).map((s) => deliveries.holds(deviceId, s));
  if (holds.length > 0 && holds.every((h) => h === 'current')) return { chip: 'current' };
  if (st && (st.status === 'failed' || st.status === 'refused' || st.status === 'cancelled')) return { chip: st.status };
  return { chip: holds.includes('outdated') ? 'outdated' : 'missing' };
}

/** Where a device of the scene stands, from pairing to the simulation. */
export type DeviceStep =
  | { step: 'offline'; simulated: boolean; rePair: boolean }
  | { step: 'incompatible' }
  | { step: 'sending'; pct: number | null }
  | { step: 'needsScene'; outdated: boolean; failed: Chip | null }
  | { step: 'notActive' }
  | { step: 'checks'; done: number; of: number }
  | { step: 'ready' }
  | { step: 'simulation' }
  | { step: 'linked' };

export function deviceStep(ctx: EditorContext, deviceId: string, sceneId: string): DeviceStep {
  const { deliveries, live, store } = ctx;
  const session = deliveries.sessionOf(deviceId);
  if (!session) {
    const assigned = centralNet().assignments.value[deviceId] !== undefined;
    return { step: 'offline', simulated: store.scene.value.id === sceneId, rePair: assigned };
  }
  const { chip, pct } = deviceChip(deliveries, deviceId, [sceneId]);
  if (chip === 'incompatible') return { step: 'incompatible' };
  if (chip === 'offering') return { step: 'sending', pct: pct ?? null };
  if (chip !== 'current') return { step: 'needsScene', outdated: chip === 'outdated', failed: chip === 'failed' || chip === 'refused' || chip === 'cancelled' ? chip : null };
  if (deliveries.activeSceneId.value !== sceneId) return { step: 'notActive' };
  const status = live.devices.value[deviceId]?.status;
  if (status?.state === 'simulation') return { step: 'simulation' };
  if (status?.state === 'ready') return { step: 'ready' };
  if (status?.state === 'preparing') return status.checks && status.checks.of > 0 ? { step: 'checks', done: status.checks.done, of: status.checks.of } : { step: 'checks', done: 0, of: 0 };
  return { step: 'linked' };
}

export function DevicesDialog({ ctx, onClose, sceneId: initial }: { ctx: EditorContext; onClose: () => void; sceneId?: string }) {
  const { deliveries, store } = ctx;
  const project = store.project.value;
  const active = deliveries.activeSceneId.value;
  const [sceneId, setSceneId] = useState(initial ?? active ?? store.scene.peek().id);
  const scene = project.scenes.find((s) => s.id === sceneId) ?? project.scenes[0]!;
  const [changedOnly, setChangedOnly] = useState(true);
  const running = ctx.rehearsal.clock.value.running;
  const devices = sceneDevices(project, scene.id).map((id) => project.devices.find((d) => d.id === id)).filter((d) => d !== undefined);
  const linked = devices.filter((d) => deliveries.sessionOf(d.id) !== null);
  const busy = devices.some((d) => {
    const st = deliveries.state.value[d.id]?.status;
    return st === 'offering' || st === 'sending';
  });
  const send = (ids: readonly string[]) => void deliveries.send(ids, [scene.id], changedOnly);
  const activate = () => {
    if (deliveries.activate(scene.id)) store.setScene(scene.id);
  };
  // Linked here and not yet anyone in the project: the device chooses on its side (board AX).
  const net = centralNet();
  const playing = new Set(Object.values(net.assignments.value));
  const choosing = net.peers.value.filter((s) => s.open.value && s.remote.value?.role === 'actor' && !playing.has(s.remote.value.instanceId));
  const operators = net.peers.value.filter((s) => s.open.value && s.remote.value?.role === 'operator');
  return (
    <Modal label={t.dv.title} onClose={onClose} wide>
      <div class="sim-modal-form sim-devices">
        <h2>{t.dv.title}</h2>
        <p class="sim-muted-text">{t.dv.lead}</p>
        <section class="sim-devices-scene" aria-labelledby="sim-devices-scene">
          <h3 id="sim-devices-scene" class="sim-form-subhead">
            {t.dv.sceneHeading}
          </h3>
          <div class="sim-row">
            <label class="sim-field sim-devices-pick">
              <span>{t.dv.scene}</span>
              <select class="sim-input" value={scene.id} onChange={(e) => setSceneId((e.target as HTMLSelectElement).value)}>
                {project.scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <span class="sim-devices-active" data-active={scene.id === active || undefined}>
              {scene.id === active ? t.dv.isActive : active ? t.dv.otherActive(project.scenes.find((s) => s.id === active)?.name ?? '') : t.dv.noneActive}
            </span>
            {scene.id !== active && (
              <button type="button" class="sim-button" disabled={running} aria-describedby={running ? 'sim-devices-clock' : undefined} data-activate onClick={activate}>
                {t.dv.activate(scene.name)}
              </button>
            )}
          </div>
          <p class="sim-muted-text">{t.dv.activeExplained}</p>
          {running && (
            <p class="sim-why" id="sim-devices-clock">
              <span>{t.net.send.clockRunning}</span>
              <button type="button" class="sim-button" onClick={() => ctx.rehearsal.pause()}>
                {t.operatorPanel.pause}
              </button>
            </p>
          )}
        </section>
        <section class="sim-devices-add" aria-labelledby="sim-devices-add">
          <h3 id="sim-devices-add" class="sim-form-subhead">
            {t.dv.addHeading}
          </h3>
          <PairSteps />
          <p class="sim-muted-text sim-pair-step">{t.net.pairStep3}</p>
        </section>
        <section class="sim-devices-list" aria-labelledby="sim-devices-list">
          <h3 id="sim-devices-list" class="sim-form-subhead">
            {t.dv.listHeading(scene.name)}
          </h3>
          {devices.length === 0 ? (
            <p class="sim-muted-text">{t.net.send.noDevices}</p>
          ) : (
            <ul class="sim-send-rows">
              {devices.map((d) => (
                <DeviceRow key={d.id} ctx={ctx} deviceId={d.id} name={d.name} sceneId={scene.id} running={running} onSend={() => send([d.id])} />
              ))}
            </ul>
          )}
          {(choosing.length > 0 || operators.length > 0) && (
            <ul class="sim-devices-others">
              {choosing.map((s) => (
                <li key={s.id} data-choosing>
                  {t.dv.choosing(s.remote.value?.name ?? t.net.newDevice)}
                </li>
              ))}
              {operators.map((s) => (
                <li key={s.id} data-operator-peer>
                  {t.dv.operatorPeer(s.remote.value?.name ?? t.net.newDevice)}
                </li>
              ))}
            </ul>
          )}
        </section>
        <label class="sim-check" title={t.net.send.changedOnlyHint}>
          <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.currentTarget.checked)} />
          {t.net.send.changedOnly}
        </label>
        {linked.length === 0 && (
          <p class="sim-why" id="sim-devices-none">
            {t.dv.noneLinked}
          </p>
        )}
        <div class="sim-inspector-actions">
          <button type="button" class="sim-button" onClick={() => (busy ? deliveries.cancel() : onClose())}>
            {busy ? t.net.send.cancel : t.net.send.close}
          </button>
          <button type="button" class="sim-button sim-primary" disabled={running || busy || linked.length === 0} aria-describedby={running ? 'sim-devices-clock' : linked.length === 0 ? 'sim-devices-none' : undefined} data-send-all onClick={() => send(devices.map((d) => d.id))}>
            {t.net.send.sendAll}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function DeviceRow({ ctx, deviceId, name, sceneId, running, onSend }: { ctx: EditorContext; deviceId: string; name: string; sceneId: string; running: boolean; onSend: () => void }) {
  const st = deviceStep(ctx, deviceId, sceneId);
  const project = ctx.store.project.value;
  const sum = sliceSummary(project, deviceId, [sceneId], ctx.deliveries.sizes.value);
  const action = (() => {
    switch (st.step) {
      case 'offline':
        return st.rePair ? (
          <button type="button" class="sim-button" onClick={() => (rePairing.value = { deviceId, name, screen: null })}>
            {t.operatorPanel.rePair}
          </button>
        ) : null;
      case 'incompatible':
        return (
          <button type="button" class="sim-button" title={t.net.send.updateHint} onClick={() => ctx.deliveries.updateApp(deviceId)}>
            {t.net.send.update}
          </button>
        );
      case 'needsScene':
        return (
          <button type="button" class="sim-button sim-primary" disabled={running} data-send onClick={onSend}>
            {t.net.activeScene.send}
          </button>
        );
      case 'ready':
        return (
          <button type="button" class="sim-button sim-primary" data-enter onClick={() => ctx.live.setSimulation(deviceId, true)}>
            {t.operatorPanel.enter}
          </button>
        );
      default:
        return null;
    }
  })();
  return (
    <li class="sim-send-row" data-device={deviceId} data-step={st.step} data-chip={deviceChip(ctx.deliveries, deviceId, [sceneId]).chip}>
      <span class="sim-send-name">
        <strong>{name}</strong>
        <small data-step-text>{t.dv.step(st)}</small>
        <small>{t.net.send.counts(sum.screens, sum.videos, formatBytes(sum.bytes, t.locale))}</small>
      </span>
      {st.step === 'sending' && <progress class="sim-send-bar" max={100} value={st.pct ?? 0} aria-label={name} />}
      {action}
    </li>
  );
}
