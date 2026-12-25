// SPDX-License-Identifier: GPL-3.0-or-later
// The operator's panel (boards E and R): the active scene's devices with their
// link, where they are, latency and battery; for the one chosen, entering or
// leaving the simulation, Reiniciar toma and Disparar; the shared variables
// shown to the operator, and the notices the devices raise. Narrow, it is the
// phone layout (board R): the list above, the chosen device below.
// It reads an OperatorSource, so an operator joined from another device
// (part 5) can feed it over the network the same way.
import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { KELVIN, type Notice, type Value, type VariableDef } from '@simulacrum/core';
import type { ShootState } from '../actor/shoot.tsx';
import { t } from '../i18n.ts';
import { latencyMs } from '../net/liveStage.ts';
import type { EditorContext } from './panels.tsx';
import { centralNet } from '../net/central.ts';
import { rePairing, type RePairTarget } from './PairDialog.tsx';
import { trace } from '../dev/trace.ts';

const VALUES_EVERY_MS = 500;

export type Presence = 'simulation' | 'ready' | 'preparing' | 'rest' | 'linked' | 'offline';

export interface OperatorRow {
  id: string;
  name: string;
  presence: Presence;
  /** The screen it shows, in the simulation: its name and id. */
  screen: string | null;
  screenId: string | null;
  /** 0 to 100, or null where the browser does not say. */
  battery: number | null;
  charging: boolean | null;
  latencyMs: number | null;
  notices: readonly Notice[];
  /** "Antes de rodar" marked on the device (AS); null when it does not say. */
  checks: { done: number; of: number } | null;
  /** Tracking and image correction as the device shows them (K, AK); null when not known. */
  shoot: ShootState | null;
  /** A real device on the network, which can open its calibration. */
  real: boolean;
}

export interface OperatorSource {
  readonly scene: ReadonlySignal<{ id: string; name: string } | null>;
  /** The project's scenes, to make another the active one; not with the clock running. */
  readonly scenes: ReadonlySignal<readonly { id: string; name: string }[]>;
  readonly canActivate: ReadonlySignal<boolean>;
  activate(sceneId: string): void;
  readonly rows: ReadonlySignal<readonly OperatorRow[]>;
  readonly commands: ReadonlySignal<readonly { id: string; name: string }[]>;
  /** The scene's messages, to name one a device dropped. */
  readonly messages: ReadonlySignal<readonly { id: string; name: string }[]>;
  readonly variables: ReadonlySignal<readonly { def: VariableDef; value: Value }[]>;
  setSimulation(deviceId: string, on: boolean): void;
  restartTake(deviceId: string): void;
  fire(deviceId: string, commandId: string): void;
  /** Live, on one device (K, AK): tracking on or off, the image correction. */
  setShoot(deviceId: string, patch: Partial<ShootState>): void;
  /** "Mostrar claqueta" (AP): once, for its length, the clock untouched. */
  showSlate(deviceId: string): void;
  /** "Calibrar" (AK): the device opens its calibration. Only a real device. */
  calibrate(deviceId: string): void;
  setVariable(variableId: string, value: Value): void;
  /** "Enviar ahora": a message a device dropped for arriving late, sent to it again now (board AW). */
  resend(deviceId: string, messageId: string): void;
  /** "Reemparejar" a device that went (board AV): only the central, which shows the code. */
  readonly rePairable?: ReadonlySignal<ReadonlySet<string>>;
  rePair?(deviceId: string): void;
}

/** The panel fed by this editor: the central's own operator. */
export function centralOperator(ctx: EditorContext, tick: ReadonlySignal<number>): OperatorSource {
  const { store, deliveries, live, rehearsal } = ctx;
  const scene = computed(() => {
    const p = store.project.value;
    return p.scenes.find((s) => s.id === deliveries.activeSceneId.value) ?? null;
  });
  return {
    scene: computed(() => (scene.value ? { id: scene.value.id, name: scene.value.name } : null)),
    scenes: computed(() => store.project.value.scenes.map((s) => ({ id: s.id, name: s.name }))),
    canActivate: computed(() => !rehearsal.clock.value.running),
    activate: (sceneId) => {
      // As "Activar igualmente" in the scenes menu: a device that lacks it rests until it is sent.
      if (deliveries.activate(sceneId)) store.setScene(sceneId);
    },
    rows: computed(() => {
      const s = scene.value;
      if (!s) return [];
      const project = store.project.value;
      const devices = live.devices.value;
      return s.participants.map((p) => {
        const device = project.devices.find((d) => d.id === p.deviceId);
        const session = deliveries.sessionOf(p.deviceId);
        const status = session ? (devices[p.deviceId]?.status ?? null) : null;
        const presence: Presence = !session ? 'offline' : (status?.state ?? 'linked');
        const screen = presence === 'simulation' && status?.screenId ? (p.screens.find((x) => x.id === status.screenId)?.name ?? null) : null;
        return {
          id: p.deviceId,
          name: device?.name ?? p.deviceId,
          presence,
          screen,
          screenId: presence === 'simulation' ? (status?.screenId ?? null) : null,
          battery: status?.battery ?? null,
          charging: status?.charging ?? null,
          latencyMs: latencyMs(session),
          notices: devices[p.deviceId]?.notices ?? [],
          checks: status?.checks ?? null,
          shoot: presence === 'simulation' ? (status?.shoot ?? null) : (rehearsal.hosts.value.get(p.deviceId)?.shoot.value ?? null),
          real: session !== null && session !== undefined,
        };
      });
    }),
    commands: computed(() => scene.value?.commands ?? []),
    messages: computed(() => scene.value?.messages ?? []),
    variables: computed(() => {
      const s = scene.value;
      if (!s) return [];
      // The values as a device has them: a real one's replica, else its preview. Read on a beat,
      // not per frame: hidden previews draw no frames, and the panel needs no more.
      void tick.value;
      const hosts = [...live.replicas.value.values(), ...rehearsal.hosts.value.values()];
      const state = hosts.map((h) => h.state).find((x) => x.sceneId === s.id);
      return s.variables.filter((v) => v.showInOperator).map((def) => ({ def, value: state?.vars.values[def.id] ?? def.initial }));
    }),
    setSimulation: (id, on) => live.setSimulation(id, on),
    restartTake: (id) => live.restartTake(id),
    fire: (id, commandId) => live.fire(id, commandId),
    setShoot: (id, patch) => live.setShoot(id, patch),
    showSlate: (id) => live.showSlate(id),
    calibrate: (id) => live.calibrate(id),
    setVariable: (id, value) => live.setVariable(id, value),
    resend: (id, messageId) => live.resend(id, messageId),
    // Paired here once and gone now: it can come back as itself.
    rePairable: computed(() => {
      const assigned = centralNet().assignments.value;
      return new Set(
        (scene.value?.participants ?? []).filter((p) => assigned[p.deviceId] !== undefined && !deliveries.sessionOf(p.deviceId)).map((p) => p.deviceId),
      );
    }),
    rePair: (id) => {
      const target = rePairTarget(ctx, id);
      if (target) rePairing.value = target;
    },
  };
}

/** "Reemparejar" for a device of the active scene: its name and where it stood when it went. */
function rePairTarget(ctx: EditorContext, id: string): RePairTarget | null {
  const { store, deliveries, live } = ctx;
  const p = store.project.peek().scenes.find((s) => s.id === deliveries.activeSceneId.peek())?.participants.find((x) => x.deviceId === id);
  if (!p) return null;
  const last = live.devices.peek()[id]?.status;
  const screen = last?.state === 'simulation' && last.screenId ? (p.screens.find((x) => x.id === last.screenId)?.name ?? null) : null;
  return { deviceId: id, name: store.project.peek().devices.find((d) => d.id === id)?.name ?? id, screen };
}

/** After this long without coming back on its standby connection, the central opens Reemparejar for it. */
const STANDBY_GRACE_MS = 15_000;

/**
 * A device that played and lost its link (design of 2026-12-22): the central
 * opens "Reemparejar" for it, unless another dialog is open (the panel's notice
 * stays). If its standby can take it back without a QR, only once it has had
 * time to.
 */
export function useRePairWhenGone(ctx: EditorContext): void {
  const gone = ctx.live.gone.value;
  useEffect(() => {
    if (!gone) return;
    const id = gone.deviceId;
    const open = () => {
      if (rePairing.peek() || ctx.deliveries.sessionOf(id) || document.querySelector('dialog[open]')) return;
      const target = rePairTarget(ctx, id);
      if (target) rePairing.value = target;
    };
    const instance = centralNet().assignments.peek()[id];
    if (instance && centralNet().reserves.canTakeBack(instance)) {
      const timer = setTimeout(open, STANDBY_GRACE_MS);
      return () => clearTimeout(timer);
    }
    open();
    return undefined;
  }, [gone]);
}

export function OperatorPanel({ ctx }: { ctx: EditorContext }) {
  const tick = useMemo(() => signal(0), []);
  const source = useMemo(() => centralOperator(ctx, tick), [ctx]);
  useEffect(() => {
    const timer = setInterval(() => tick.value++, VALUES_EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return <Operator source={source} />;
}

const DOT: Record<Presence, string> = { simulation: 'live', ready: 'ready', preparing: 'ready', rest: 'linked', linked: 'linked', offline: 'off' };

export function Operator({ source }: { source: OperatorSource }) {
  const scene = source.scene.value;
  const rows = source.rows.value;
  const [chosen, setChosen] = useState<string | null>(null);
  const row = rows.find((r) => r.id === chosen) ?? rows[0] ?? null;
  const picker = (
    <select
      class="sim-input sim-op-scene"
      aria-label={t.operatorPanel.activeScene}
      title={source.canActivate.value ? undefined : t.operatorPanel.clockRunning}
      disabled={!source.canActivate.value}
      value={scene?.id ?? ''}
      onChange={(e) => source.activate((e.target as HTMLSelectElement).value)}
    >
      {!scene && <option value="">{t.operatorPanel.noSceneOption}</option>}
      {source.scenes.value.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
  if (!scene) {
    return (
      <div class="sim-operator">
        <div class="sim-op-list">
          <div class="sim-op-head">{picker}</div>
          <p class="sim-empty">{t.operatorPanel.noScene}</p>
        </div>
      </div>
    );
  }
  const inSim = rows.filter((r) => r.presence === 'simulation').length;
  return (
    <div class="sim-operator" aria-label={t.panels.operator}>
      <div class="sim-op-list">
        <div class="sim-op-head">
          {picker}
          <span class="sim-op-count">{t.operatorPanel.inSimulation(inSim)}</span>
        </div>
        <ul role="listbox" aria-label={t.operatorPanel.devices}>
          {rows.map((r) => (
            <li key={r.id} role="option" aria-selected={r.id === row?.id} class="sim-op-row" tabIndex={0} onClick={() => setChosen(r.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setChosen(r.id))} data-device={r.id}>
              <span class="sim-op-dot" data-state={DOT[r.presence]} aria-hidden="true" />
              <span class="sim-op-name">
                {r.name}
                <small data-presence={r.presence}>
                  {t.operatorPanel.presence(r.presence, r.screen)}
                  {r.checks && r.checks.of > 0 && <span data-checks>{` · ${t.operatorPanel.checks(r.checks.done, r.checks.of)}`}</span>}
                </small>
              </span>
              <span class="sim-op-figures">
                <span title={t.operatorPanel.batteryTitle} data-battery>
                  {r.battery === null ? <span aria-label={t.operatorPanel.unavailable}>—</span> : `${r.battery} %${r.charging ? ' +' : ''}`}
                </span>
                <span title={t.operatorPanel.latencyTitle} data-latency>
                  {r.latencyMs === null ? '—' : `${r.latencyMs} ms`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      {row && <DeviceDetail source={source} row={row} />}
    </div>
  );
}

function DeviceDetail({ source, row }: { source: OperatorSource; row: OperatorRow }) {
  const commands = source.commands.value;
  const variables = source.variables.value;
  const linked = row.presence !== 'offline';
  const live = row.presence === 'simulation';
  return (
    <section class="sim-op-detail" aria-label={row.name} data-detail={row.id}>
      <h3>{row.name}</h3>
      <div class="sim-op-actions">
        {live ? (
          <button type="button" class="sim-button" onClick={() => source.setSimulation(row.id, false)}>
            {t.operatorPanel.leave}
          </button>
        ) : (
          <button type="button" class="sim-button" disabled={row.presence !== 'ready'} title={row.presence !== 'ready' ? t.operatorPanel.enterNeedsReady : undefined} onClick={() => source.setSimulation(row.id, true)}>
            {t.operatorPanel.enter}
          </button>
        )}
        <button type="button" class="sim-button" disabled={linked && !live} onClick={() => source.restartTake(row.id)}>
          {t.operatorPanel.restartTake}
        </button>
        {source.rePairable?.value.has(row.id) && (
          <button type="button" class="sim-button sim-primary" onClick={() => source.rePair?.(row.id)}>
            {t.operatorPanel.rePair}
          </button>
        )}
        <button type="button" class="sim-button" disabled={!row.real} title={row.real ? t.operatorPanel.calibrateTip : t.operatorPanel.calibrateNeedsReal} onClick={() => source.calibrate(row.id)}>
          {t.operatorPanel.calibrate}
        </button>
        <button type="button" class="sim-button" disabled={linked && !live} title={t.operatorPanel.showSlateTip} onClick={() => source.showSlate(row.id)}>
          {t.operatorPanel.showSlate}
        </button>
      </div>
      {commands.length > 0 && (
        <>
          <h4>{t.operatorPanel.fire}</h4>
          <ul class="sim-op-commands">
            {commands.map((c) => (
              <li key={c.id}>
                <span>{c.name}</span>
                <button type="button" class="sim-button" data-command={c.id} onClick={() => source.fire(row.id, c.id)}>
                  {t.operatorPanel.launch}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>{t.operatorPanel.image}</h4>
      <div class="sim-op-image" title={row.shoot ? undefined : t.operatorPanel.imageUnknown}>
        <label>
          <span>{t.operatorPanel.temperature}</span>
          <input
            type="range"
            disabled={!row.shoot}
            min={KELVIN.min}
            max={KELVIN.max}
            step={100}
            value={row.shoot?.colorTemperatureK ?? KELVIN.neutral}
            aria-valuetext={`${row.shoot?.colorTemperatureK ?? KELVIN.neutral} K`}
            onInput={(e) => source.setShoot(row.id, { colorTemperatureK: Number(e.currentTarget.value) })}
          />
          <output data-kelvin>{`${row.shoot?.colorTemperatureK ?? KELVIN.neutral} K`}</output>
        </label>
        <label title={t.operatorPanel.trackingTip}>
          <input type="checkbox" disabled={!row.shoot} checked={row.shoot?.tracking ?? false} onChange={(e) => source.setShoot(row.id, { tracking: e.currentTarget.checked })} />
          <span>{t.operatorPanel.tracking}</span>
        </label>
      </div>
      {variables.length > 0 && (
        <>
          <h4>{t.operatorPanel.variables}</h4>
          <ul class="sim-op-vars">
            {variables.map(({ def, value }) => (
              <li key={def.id}>
                <VarControl def={def} value={value} onSet={(v) => source.setVariable(def.id, v)} />
              </li>
            ))}
          </ul>
        </>
      )}
      {row.notices.length > 0 && (
        <>
          <h4>{t.operatorPanel.notices}</h4>
          <ul class="sim-op-notices" aria-live="polite">
            {row.notices
              .slice(-8)
              .reverse()
              .map((n, i) => {
                // Board AW: a message that arrived too late, named, with "Enviar ahora".
                if (n.code === 'messageDropped' && n.params['reason'] === 'late') {
                  const messageId = String(n.params['messageId']);
                  const name = source.messages.value.find((m) => m.id === messageId)?.name ?? messageId;
                  return (
                    <li key={i} data-dropped={messageId}>
                      <span>{t.operatorPanel.dropped(name, row.name, Math.round(Number(n.params['delayUs']) / 1e6))}</span>
                      <button type="button" class="sim-button" onClick={() => source.resend(row.id, messageId)}>
                        {t.operatorPanel.sendNow}
                      </button>
                    </li>
                  );
                }
                return <li key={i}>{t.operatorPanel.notice(n.code, n.params)}</li>;
              })}
          </ul>
        </>
      )}
    </section>
  );
}

function VarControl({ def, value, onSet }: { def: VariableDef; value: Value; onSet: (v: Value) => void }) {
  if (def.type === 'boolean') {
    return (
      <label class="sim-op-var">
        <input type="checkbox" checked={value === true} data-variable={def.id} onChange={(e) => onSet((e.target as HTMLInputElement).checked)} />
        <span>{def.name}</span>
      </label>
    );
  }
  if (def.type === 'option') {
    return (
      <label class="sim-op-var">
        <span>{def.name}</span>
        <select class="sim-input" value={String(value)} data-variable={def.id} onChange={(e) => onSet((e.target as HTMLSelectElement).value)}>
          {(def.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label class="sim-op-var">
      <span>{def.name}</span>
      <input
        class="sim-input"
        type={(def.type === 'number' ? 'number' : 'text') as 'text'}
        value={String(value)}
        data-variable={def.id}
        onChange={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          trace('panel.change', { id: def.id, raw, shown: String(value) });
          if (def.type !== 'number') return onSet(raw);
          const n = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(n)) onSet(n);
        }}
      />
    </label>
  );
}
