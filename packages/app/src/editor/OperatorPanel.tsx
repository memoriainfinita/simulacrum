// SPDX-License-Identifier: GPL-3.0-or-later
// The operator's panel (boards E and R): above, what is the whole scene's (the
// scene, the take's notes and the shared variables shown to the operator);
// below, the scene's devices with their link, where they are, latency and
// battery, and for the one chosen, entering or leaving the simulation,
// Reiniciar toma, Disparar and the notices it raised. Narrow, it is the phone
// layout (board R): one above the other. With no actor linked it drives the
// scene open in the editor, whose previews play it ("Ensayo en el editor",
// 2026-12-28); a disabled control says why where it is seen.
// It reads an OperatorSource, so an operator joined from another device
// (part 5) can feed it over the network the same way.
import { computed, signal, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { KELVIN, type Notice, type Value, type VariableDef } from '@simulacrum/core';
import type { ShootState } from '../actor/shoot.tsx';
import { t } from '../i18n.ts';
import { latencyMs } from '../net/liveStage.ts';
import type { EditorContext } from './panels.tsx';
import { centralNet } from '../net/central.ts';
import { rePairing, type RePairTarget } from './PairDialog.tsx';
import { trace } from '../dev/trace.ts';
import { projectDialog } from './ProjectMenu.tsx';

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
  /** Not linked, and played by a preview in the central's editor. */
  simulated: boolean;
}

export interface OperatorSource {
  readonly scene: ReadonlySignal<{ id: string; name: string } | null>;
  /** "Ensayo en el editor": no actor linked; the scene is the one open in the editor, and choosing another opens it. */
  readonly rehearsal: ReadonlySignal<boolean>;
  /** The take the clock plays, with its notes, read only (the Tomas panel edits them). */
  readonly take: ReadonlySignal<{ name: string; notes: string } | null>;
  /** Actors linked now: with none active yet, the panel asks for a scene. */
  readonly linkedActors: ReadonlySignal<number>;
  /** The scene open in this editor, when it is not the active one: the clock does not reach the devices. Only the central's own panel. */
  readonly openElsewhere?: ReadonlySignal<{ id: string; name: string } | null>;
  /** Opens the active scene in the editor. */
  openActive?(): void;
  /** Stops the clock, the way out of what it holds (Parar). */
  stopClock?(): void;
  /** Opens Dispositivos, to pair the real ones. Only the central's own panel. */
  openDevices?(): void;
  /** The project's scenes, to make another the active one; not with the clock running. */
  readonly scenes: ReadonlySignal<readonly { id: string; name: string }[]>;
  readonly canActivate: ReadonlySignal<boolean>;
  activate(sceneId: string): void;
  readonly rows: ReadonlySignal<readonly OperatorRow[]>;
  readonly commands: ReadonlySignal<readonly { id: string; name: string; purpose?: string }[]>;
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
  const linkedActors = computed(() => centralNet().peers.value.filter((x) => x.open.value && x.remote.value?.role === 'actor').length);
  const rehearsing = computed(() => linkedActors.value === 0);
  const scene = computed(() => {
    if (rehearsing.value) return store.scene.value;
    const p = store.project.value;
    return p.scenes.find((s) => s.id === deliveries.activeSceneId.value) ?? null;
  });
  const shownIsOpen = computed(() => scene.value?.id === store.scene.value.id);
  return {
    scene: computed(() => (scene.value ? { id: scene.value.id, name: scene.value.name } : null)),
    rehearsal: rehearsing,
    linkedActors,
    take: computed(() => {
      const s = scene.value;
      void rehearsal.activeTakes.value;
      const id = s ? rehearsal.takeId(store.project.value, s.id) : null;
      const take = s?.takes.find((x) => x.id === id) ?? null;
      return take ? { name: take.name, notes: take.notes ?? '' } : null;
    }),
    openElsewhere: computed(() => (!rehearsing.value && scene.value && !shownIsOpen.value ? { id: store.scene.value.id, name: store.scene.value.name } : null)),
    openActive: () => {
      const id = deliveries.activeSceneId.peek();
      if (id) store.setScene(id);
    },
    stopClock: () => rehearsal.pause(),
    openDevices: () => (projectDialog.value = 'devices'),
    scenes: computed(() => store.project.value.scenes.map((s) => ({ id: s.id, name: s.name }))),
    canActivate: computed(() => !rehearsal.clock.value.running),
    activate: (sceneId) => {
      if (rehearsal.clock.peek().running) return;
      // Rehearsing in the editor, choosing a scene opens it; there is no device to tell.
      if (rehearsing.peek()) return store.setScene(sceneId);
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
          simulated: !session && shownIsOpen.value,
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

let whyIds = 0;

/** Why a control is disabled, said where it is seen (2026-12-28), with the way out when there is one. */
function Why({ id, text, children }: { id: string; text: string; children?: ComponentChildren }) {
  return (
    <p class="sim-why" id={id} data-why>
      <span>{text}</span>
      {children}
    </p>
  );
}

export function Operator({ source }: { source: OperatorSource }) {
  const scene = source.scene.value;
  const rows = source.rows.value;
  const rehearsal = source.rehearsal.value;
  const [chosen, setChosen] = useState<string | null>(null);
  const [ids] = useState(() => ({ clock: `sim-why-${++whyIds}` }));
  const row = rows.find((r) => r.id === chosen) ?? rows[0] ?? null;
  const blocked = !source.canActivate.value;
  const picker = (
    <label class="sim-op-pick">
      <span>{rehearsal ? t.operatorPanel.openScene : t.operatorPanel.activeScene}</span>
      <select
        class="sim-input sim-op-scene"
        disabled={blocked}
        aria-describedby={blocked ? ids.clock : undefined}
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
    </label>
  );
  const clockWhy = blocked && (
    <Why id={ids.clock} text={t.operatorPanel.clockRunning}>
      {source.stopClock && (
        <button type="button" class="sim-button" onClick={() => source.stopClock?.()}>
          {t.operatorPanel.pause}
        </button>
      )}
    </Why>
  );
  if (!scene) {
    return (
      <div class="sim-operator" aria-label={t.panels.operator}>
        <section class="sim-op-scene-block">
          {picker}
          {clockWhy}
          <p class="sim-empty">{t.operatorPanel.noScene(source.linkedActors.value)}</p>
        </section>
      </div>
    );
  }
  const inSim = rows.filter((r) => r.presence === 'simulation').length;
  const take = source.take.value;
  const variables = source.variables.value;
  const elsewhere = source.openElsewhere?.value ?? null;
  return (
    <div class="sim-operator" aria-label={t.panels.operator} data-mode={rehearsal ? 'rehearsal' : 'active'}>
      <section class="sim-op-scene-block" aria-label={t.operatorPanel.sceneBlock}>
        <div class="sim-op-head">
          {picker}
          <span class="sim-op-count">{rehearsal ? t.operatorPanel.rehearsal : t.operatorPanel.inSimulation(inSim)}</span>
        </div>
        {/* With the clock running, what it holds takes the place of the explanation: the panel does not jump. */}
        {blocked ? (
          clockWhy
        ) : (
          <p class="sim-op-mode">
            <span>{rehearsal ? t.operatorPanel.rehearsalText : t.operatorPanel.activeText}</span>
            {rehearsal && source.openDevices && (
              <button type="button" class="sim-link" onClick={() => source.openDevices?.()}>
                {t.operatorPanel.connectDevices}
              </button>
            )}
          </p>
        )}
        {elsewhere && (
          <p class="sim-notice sim-caution" data-elsewhere>
            <span>{t.operatorPanel.openElsewhere(elsewhere.name, scene.name)}</span>
            <button type="button" class="sim-button" disabled={blocked} aria-describedby={blocked ? ids.clock : undefined} onClick={() => source.openActive?.()}>
              {t.operatorPanel.openActive(scene.name)}
            </button>
          </p>
        )}
        {take && (
          <div class="sim-op-notes" data-notes>
            <h3>{t.operatorPanel.takeNotes(take.name)}</h3>
            {take.notes.trim() ? <p>{take.notes}</p> : <p class="sim-muted-text">{t.operatorPanel.noNotes}</p>}
          </div>
        )}
        {variables.length > 0 && (
          <div class="sim-op-shared">
            <h3>{t.operatorPanel.variables}</h3>
            <ul class="sim-op-vars">
              {variables.map(({ def, value }) => (
                <li key={def.id}>
                  <VarControl def={def} value={value} onSet={(v) => source.setVariable(def.id, v)} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <div class="sim-op-list">
        <div class="sim-op-head">
          <span>{t.operatorPanel.devices}</span>
        </div>
        <ul role="listbox" aria-label={t.operatorPanel.devices}>
          {rows.map((r) => (
            <li key={r.id} role="option" aria-selected={r.id === row?.id} class="sim-op-row" tabIndex={0} onClick={() => setChosen(r.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setChosen(r.id))} data-device={r.id}>
              <span class="sim-op-dot" data-state={DOT[r.presence]} aria-hidden="true" />
              <span class="sim-op-name">
                {r.name}
                <small data-presence={r.presence}>
                  {t.operatorPanel.presence(r.presence, r.screen, r.simulated)}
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
  const linked = row.presence !== 'offline';
  const live = row.presence === 'simulation';
  const [ids] = useState(() => ({ enter: `sim-why-${++whyIds}`, sim: `sim-why-${++whyIds}`, real: `sim-why-${++whyIds}`, image: `sim-why-${++whyIds}` }));
  // Not linked: one reason for Entrar and Calibrar, which need the real device.
  const enterWhy = !linked ? t.operatorPanel.offlineWhy(row.simulated) : !live && row.presence !== 'ready' ? t.operatorPanel.enterBlocked(row.presence) : null;
  const needsSim = linked && !live;
  return (
    <section class="sim-op-detail" aria-label={row.name} data-detail={row.id}>
      <h3>{row.name}</h3>
      <div class="sim-op-actions">
        {live ? (
          <button type="button" class="sim-button" onClick={() => source.setSimulation(row.id, false)}>
            {t.operatorPanel.leave}
          </button>
        ) : (
          <button type="button" class="sim-button" disabled={enterWhy !== null} aria-describedby={enterWhy ? ids.enter : undefined} onClick={() => source.setSimulation(row.id, true)}>
            {t.operatorPanel.enter}
          </button>
        )}
        <button type="button" class="sim-button" disabled={needsSim} aria-describedby={needsSim ? ids.sim : undefined} onClick={() => source.restartTake(row.id)}>
          {t.operatorPanel.restartTake}
        </button>
        {source.rePairable?.value.has(row.id) && (
          <button type="button" class="sim-button sim-primary" onClick={() => source.rePair?.(row.id)}>
            {t.operatorPanel.rePair}
          </button>
        )}
        <button type="button" class="sim-button" disabled={!row.real} aria-describedby={row.real ? undefined : !linked ? ids.enter : ids.real} title={row.real ? t.operatorPanel.calibrateTip : undefined} onClick={() => source.calibrate(row.id)}>
          {t.operatorPanel.calibrate}
        </button>
        <button type="button" class="sim-button" disabled={needsSim} aria-describedby={needsSim ? ids.sim : undefined} title={t.operatorPanel.showSlateTip} onClick={() => source.showSlate(row.id)}>
          {t.operatorPanel.showSlate}
        </button>
      </div>
      {enterWhy && <Why id={ids.enter} text={enterWhy} />}
      {needsSim && <Why id={ids.sim} text={t.operatorPanel.needsSimulation} />}
      {linked && !row.real && <Why id={ids.real} text={t.operatorPanel.calibrateNeedsReal} />}
      {commands.length > 0 && (
        <>
          <h4>{t.operatorPanel.fire}</h4>
          <ul class="sim-op-commands">
            {commands.map((c) => (
              <li key={c.id}>
                <span>
                  {c.name}
                  {c.purpose && <small class="sim-op-purpose">{c.purpose}</small>}
                </span>
                <button type="button" class="sim-button" data-command={c.id} onClick={() => source.fire(row.id, c.id)}>
                  {t.operatorPanel.launch}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>{t.operatorPanel.image}</h4>
      <div class="sim-op-image">
        <label>
          <span>{t.operatorPanel.temperature}</span>
          <input
            type="range"
            disabled={!row.shoot}
            aria-describedby={row.shoot ? undefined : ids.image}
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
          <input type="checkbox" disabled={!row.shoot} aria-describedby={row.shoot ? undefined : ids.image} checked={row.shoot?.tracking ?? false} onChange={(e) => source.setShoot(row.id, { tracking: e.currentTarget.checked })} />
          <span>{t.operatorPanel.tracking}</span>
        </label>
      </div>
      {!row.shoot && <Why id={ids.image} text={t.operatorPanel.imageUnknown} />}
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
  return (
    <>
      <VarInput def={def} value={value} onSet={onSet} />
      {def.purpose && <small class="sim-op-purpose">{def.purpose}</small>}
    </>
  );
}

function VarInput({ def, value, onSet }: { def: VariableDef; value: Value; onSet: (v: Value) => void }) {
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
