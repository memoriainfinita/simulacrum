// SPDX-License-Identifier: GPL-3.0-or-later
// "Enviar a dispositivos" (board L): the scenes to send, the active one
// marked; one row per device of those scenes with what its part holds, a bar
// while it travels and how it stands. Nothing is sent with the clock running.
import { useState } from 'preact/hooks';
import { t } from '../i18n.ts';
import { sceneDevices, sliceSummary, type Deliveries } from '../net/delivery.ts';
import { formatBytes } from './dataModel.ts';
import type { EditorContext } from './panels.tsx';
import { Modal } from './popover.tsx';

type Chip = keyof typeof t.net.send.chips;

/** How a device stands for the chosen scenes. */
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

export function SendDialog({ ctx, onClose, sceneIds: initial }: { ctx: EditorContext; onClose: () => void; sceneIds?: readonly string[] }) {
  const { deliveries } = ctx;
  const project = ctx.store.project.value;
  const active = deliveries.activeSceneId.value;
  const [chosen, setChosen] = useState<readonly string[]>(initial ?? [active ?? ctx.store.scene.peek().id]);
  const [changedOnly, setChangedOnly] = useState(true);
  const running = ctx.rehearsal.clock.value.running;
  const devices = project.devices.filter((d) => chosen.some((s) => sceneDevices(project, s).includes(d.id)));
  const busy = devices.some((d) => {
    const st = deliveries.state.value[d.id]?.status;
    return st === 'offering' || st === 'sending';
  });
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : project.scenes.filter((s) => s.id === id || chosen.includes(s.id)).map((s) => s.id));
  return (
    <Modal label={t.net.send.title} onClose={onClose} wide>
      <div class="sim-modal-form sim-send">
        <h2>{t.net.send.title}</h2>
        {running && (
          <p role="status" class="sim-notice sim-caution">
            {t.net.send.clockRunning}
          </p>
        )}
        <fieldset class="sim-send-scenes">
          <legend class="sim-form-subhead">{t.net.send.scenes}</legend>
          <div class="sim-tl-chips">
            {project.scenes.map((s) => (
              <button key={s.id} type="button" class="sim-chip" aria-pressed={chosen.includes(s.id)} onClick={() => toggle(s.id)}>
                {s.name}
                {s.id === active && <span class="sim-send-active"> · {t.net.send.active}</span>}
              </button>
            ))}
          </div>
        </fieldset>
        {devices.length === 0 ? (
          <p class="sim-muted-text">{t.net.send.noDevices}</p>
        ) : (
          <ul class="sim-send-rows">
            {devices.map((d) => {
              const sum = sliceSummary(project, d.id, chosen, deliveries.sizes.value);
              const { chip, pct } = deviceChip(deliveries, d.id, chosen);
              return (
                <li key={d.id} class="sim-send-row" data-device={d.id} data-chip={chip}>
                  <span class="sim-send-name">
                    <strong>{d.name}</strong>
                    <small>{t.net.send.counts(sum.screens, sum.videos, formatBytes(sum.bytes, t.locale))}</small>
                  </span>
                  <progress class="sim-send-bar" max={100} value={chip === 'current' ? 100 : (pct ?? 0)} aria-label={d.name} />
                  <span class="sim-chip sim-send-chip">{pct !== undefined ? `${pct} %` : t.net.send.chips[chip]}</span>
                  {chip === 'incompatible' && (
                    <button type="button" class="sim-button" title={t.net.send.updateHint} onClick={() => deliveries.updateApp(d.id)}>
                      {t.net.send.update}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <label class="sim-check" title={t.net.send.changedOnlyHint}>
          <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.currentTarget.checked)} />
          {t.net.send.changedOnly}
        </label>
        <div class="sim-inspector-actions">
          <button
            type="button"
            class="sim-button"
            onClick={() => {
              if (busy) deliveries.cancel();
              else onClose();
            }}
          >
            {busy ? t.net.send.cancel : t.net.send.close}
          </button>
          <button
            type="button"
            class="sim-button sim-primary"
            disabled={running || busy || !devices.some((d) => deliveries.sessionOf(d.id) !== null)}
            onClick={() => void deliveries.send(devices.map((d) => d.id), chosen, changedOnly)}
          >
            {t.net.send.sendAll}
          </button>
        </div>
      </div>
    </Modal>
  );
}
