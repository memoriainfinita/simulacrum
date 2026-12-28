// SPDX-License-Identifier: GPL-3.0-or-later
// Preparar on a device joined as actor, in four steps: which device of the
// scene it is (AX), the checks (N on phones and tablets, N2 on a PC, AI on a
// monitor), what is set by hand before shooting (AS), and ready (N). The
// central sends the scene later in the block; until then "Entrar en
// simulación" waits for it.
import { installedHere, installPrompt, promptInstall } from '../system/install.ts';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Calibration } from '@simulacrum/core';
import { CalibrationView } from './Calibration.tsx';
import { currentHost } from '../actor/current.ts';
import { t } from '../i18n.ts';
import { DeviceServices } from '../actor/deviceServices.ts';
import { Modal } from '../editor/popover.tsx';
import type { RosterDevice } from '../net/joinedActor.ts';
import type { PreparingActor } from './actorSource.ts';
import { apparentType, beforeFor, checksFor, fitCheck, isWindows, LOW_BATTERY, typeMismatch, type CheckSpec } from './prepare.ts';
import { playTestTone, unlockAudio } from './tone.ts';
import { Simulation } from './Simulation.tsx';
import { pendingUpdate } from '../sw/pending.ts';
import { checkForUpdate } from '../sw/register.ts';

type Step = 'choose' | 'checks' | 'before' | 'ready' | 'simulation';
const STEPS: Step[] = ['choose', 'checks', 'before', 'ready'];

export function ActorPrepare({ actor, muted, rejoin = null }: { actor: PreparingActor; muted: boolean; rejoin?: string | null }) {
  const [step, setStep] = useState<Step>('choose');
  // Back after leaving the page by accident (net/rejoin.ts): the same device again, and straight into the simulation once it can.
  const [returning, setReturning] = useState(rejoin !== null);
  const device = actor.device.value;
  const deviceId = actor.deviceId.value;
  // The central gives the device asked for: on to the checks. Taken away (replaced): back to choosing.
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  useEffect(() => {
    if (deviceId !== null && deviceId === waitingFor) {
      setWaitingFor(null);
      setStep(returning ? 'ready' : 'checks');
    }
    if (deviceId === null && step !== 'choose') setStep('choose');
  }, [deviceId, waitingFor]);
  useEffect(() => {
    if (actor.refused.value !== null) {
      setWaitingFor(null);
      setReturning(false);
    }
  }, [actor.refused.value]);
  const roster = actor.roster.value;
  useEffect(() => {
    if (!returning || !rejoin || !roster || waitingFor !== null || step !== 'choose') return;
    if (!roster.devices.some((d) => d.id === rejoin)) return setReturning(false);
    if (actor.deviceId.peek() === rejoin) setStep('ready');
    else {
      setWaitingFor(rejoin);
      actor.ask(rejoin);
    }
  }, [roster, returning]);

  // The operator's panel sees where it is; the simulation reports for itself.
  useEffect(() => {
    if (deviceId !== null) actor.report?.(step === 'simulation' ? null : step === 'ready' ? 'ready' : 'preparing');
  }, [step, deviceId]);
  // The operator's Activar and Desactivar (board E). Out of Listo the device is not ready to enter.
  const asked = actor.asked?.value;
  useEffect(() => {
    if (!asked) return;
    if (asked.on && step === 'ready') setStep('simulation');
    if (!asked.on && step === 'simulation') setStep('ready');
  }, [asked]);
  // One set of services for the whole preparation: the screen stays on through it.
  const services = useMemo(
    () =>
      device
        ? new DeviceServices({ orientation: device.profile.orientation, pc: device.type === 'pc' || device.type === 'monitor', unlockSound: unlockAudio, onAnyGesture: false })
        : null,
    [device?.id],
  );
  useEffect(() => () => services?.dispose(), [services]);
  // Calibration (AK): from the check, or the operator's "Calibrar" at any step.
  const [calibrating, setCalibrating] = useState(false);
  const [saved, setSaved] = useState<'project' | 'here' | null>(null);
  const [savedProfile, setSavedProfile] = useState<Calibration | null>(null);
  const asks = actor.calibrateAsked.value;
  const firstAsk = useRef(asks);
  useEffect(() => {
    if (asks !== firstAsk.current && device) setCalibrating(true);
  }, [asks]);

  if (step === 'choose' || !device || !services)
    return (
      <ChooseDevice
        actor={actor}
        onChosen={(id) => {
          if (actor.deviceId.peek() === id) setStep('checks');
          else {
            setWaitingFor(id);
            actor.ask(id);
          }
        }}
      />
    );
  const n = STEPS.indexOf(step) + 1;
  const sub = `${device.name} · ${t.net.stepOf(n, STEPS.length)}`;
  const overlay = calibrating && (
    <CalibrationView
      device={{ ...device, calibration: savedProfile ?? device.calibration }}
      others={(actor.roster.value?.devices ?? []).filter((d) => d.id !== device.id)}
      saved={saved}
      onClose={() => {
        setCalibrating(false);
        setSaved(null);
      }}
      onSave={(profile) => {
        actor.saveCalibration(profile);
        setSavedProfile(profile);
        setSaved(actor.central?.current.peek() ? 'project' : 'here');
        // Playing now: the new correction shows at once.
        currentHost.peek()?.setShoot({ colorTemperatureK: profile.colorTemperatureK, brightness: profile.brightness });
      }}
    />
  );
  const calibrated = savedProfile !== null || device.calibration !== undefined;
  let body;
  if (step === 'checks')
    body = <Checks device={device} services={services} muted={muted} sub={sub} calibrated={calibrated} onCalibrate={() => setCalibrating(true)} onBack={() => setStep('choose')} onNext={() => setStep('before')} />;
  else if (step === 'before') body = <Before actor={actor} device={device} sub={sub} onBack={() => setStep('checks')} onNext={() => setStep('ready')} />;
  else if (step === 'simulation') body = <Simulation actor={actor} muted={muted} onLeave={() => setStep('ready')} />;
  else
    body = (
      <Ready
        actor={actor}
        device={device}
        returning={returning}
        onBack={() => {
          setReturning(false);
          setStep('before');
        }}
        onEnter={() => {
          // Back after a reload: full screen, the screen kept on, the orientation and the sound are asked inside this tap.
          if (returning) void services.enter();
          setReturning(false);
          setStep('simulation');
        }}
      />
    );
  return (
    <>
      {body}
      {overlay}
    </>
  );
}

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <header class="sim-prep-head">
      <h2 id="sim-prep-title">{title}</h2>
      <p class="sim-muted-text">{sub}</p>
    </header>
  );
}

function Nav({ onBack, onNext, busy }: { onBack?: () => void; onNext: () => void; busy?: boolean }) {
  return (
    <div class="sim-prep-nav">
      {onBack && (
        <button type="button" class="sim-button" onClick={onBack}>
          {t.net.back}
        </button>
      )}
      <button type="button" class="sim-button sim-primary" onClick={onNext} disabled={busy} aria-busy={busy}>
        {t.net.next}
      </button>
    </div>
  );
}

function ChooseDevice({ actor, onChosen }: { actor: PreparingActor; onChosen: (deviceId: string) => void }) {
  const roster = actor.roster.value;
  const choices = actor.choices.value;
  const [selected, setSelected] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<RosterDevice | null>(null);
  const asking = actor.asking.value;
  const devices = roster?.devices ?? [];
  // Its own device, or else the first free one, until the person picks.
  const current = selected !== null && choices[selected] !== 'taken' ? selected : (devices.find((d) => choices[d.id] === 'mine') ?? devices.find((d) => choices[d.id] === 'free'))?.id ?? null;
  const chosen = devices.find((d) => d.id === current) ?? null;
  const looks = apparentType(navigator.userAgent, navigator.maxTouchPoints);
  const refused = devices.find((d) => d.id === actor.refused.value);
  if (!roster)
    return (
      <section class="sim-prep" aria-busy="true">
        <p role="status" class="sim-muted-text">
          {t.net.waitingRoster}
        </p>
      </section>
    );
  const next = () => {
    if (!chosen) return;
    if (choices[chosen.id] === 'lost') setConfirm(chosen);
    else onChosen(chosen.id);
  };
  return (
    <section class="sim-prep" aria-labelledby="sim-prep-title">
      <header class="sim-prep-head">
        <h2 id="sim-prep-title">{t.net.whichDevice}</h2>
        {actor.scenes && actor.chooseScene ? (
          <label class="sim-field sim-prep-scene">
            <span>{t.net.scene}</span>
            <select
              value={roster.scene.id}
              onChange={(e) => {
                setSelected(null);
                actor.chooseScene?.(e.currentTarget.value);
              }}
            >
              {actor.scenes.value.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p class="sim-muted-text">{roster.scene.name}</p>
        )}
      </header>
      {actor.replaced.value && (
        <p role="alert" class="sim-notice">
          {t.net.replacedHere}
        </p>
      )}
      {refused && (
        <p role="alert" class="sim-notice">
          {t.net.takenNow(refused.name)}
        </p>
      )}
      {devices.length === 0 ? (
        <p class="sim-muted-text">{t.net.noSceneDevices}</p>
      ) : (
        <fieldset class="sim-choices">
          <legend class="sim-visually-hidden">{t.net.whichDevice}</legend>
          {devices.map((d) => {
            const state = choices[d.id] ?? 'free';
            return (
              <label key={d.id} class="sim-choice" data-state={state} data-device={d.id}>
                <input type="radio" name="sim-device" checked={current === d.id} disabled={state === 'taken'} onChange={() => setSelected(d.id)} />
                <span>
                  {d.name}
                  <small>
                    {t.sc.types[d.type]} · {t.net.choice[state]}
                  </small>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      {chosen && typeMismatch(chosen.type, looks) && (
        <p class="sim-notice sim-caution" role="note">
          {t.net.typeMismatch(t.net.article[looks], chosen.name, t.net.article[chosen.type])}
        </p>
      )}
      <Nav onNext={next} busy={asking !== null || !chosen} />
      {confirm && (
        <Modal label={t.net.replaceTitle(confirm.name)} onClose={() => setConfirm(null)}>
          <div class="sim-modal-form">
            <h2>{t.net.replaceTitle(confirm.name)}</h2>
            <p>{t.net.replaceBody}</p>
            <div class="sim-modal-actions">
              <button type="button" class="sim-button" onClick={() => setConfirm(null)}>
                {t.net.cancel}
              </button>
              <button
                type="button"
                class="sim-button sim-primary"
                onClick={() => {
                  setConfirm(null);
                  onChosen(confirm.id);
                }}
              >
                {t.net.replace}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

type RowState = 'ok' | 'todo' | 'warn' | 'na';
interface Row {
  spec: CheckSpec;
  state: RowState;
  action?: { label: string; run: () => void; disabled?: boolean } | undefined;
  pill?: string | undefined;
  hint?: string | undefined;
}

function useScreenSize() {
  const read = () => ({ w: screen.width, h: screen.height });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const on = () => setSize(read());
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  return size;
}

type Persist = 'ok' | 'todo' | 'denied' | 'unavailable';

function Checks({
  device,
  services,
  muted,
  sub,
  calibrated,
  onCalibrate,
  onBack,
  onNext,
}: {
  device: RosterDevice;
  services: DeviceServices;
  muted: boolean;
  sub: string;
  calibrated: boolean;
  onCalibrate: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const st = services.status.value;
  const [sound, setSound] = useState(false);
  const [persist, setPersist] = useState<Persist>('todo');
  const size = useScreenSize();
  useEffect(() => {
    const s = navigator.storage;
    if (!s?.persist) setPersist('unavailable');
    else void s.persisted().then((p) => p && setPersist('ok'));
  }, []);
  const enter = () => void services.enter();
  const windows = isWindows(navigator.userAgent);
  const nav = navigator as Navigator & { wakeLock?: unknown; keyboard?: { lock?: unknown } };
  const orientationLock = typeof (screen.orientation as ScreenOrientation & { lock?: unknown }).lock === 'function';
  const row = (spec: CheckSpec): Row => {
    const ok = (yes: boolean, action?: Row['action'], hint?: string): Row => ({ spec, state: yes ? 'ok' : 'todo', action: yes ? undefined : action, hint });
    const unavailable = (hint?: string): Row => ({ spec, state: 'na', pill: t.net.checkPills.unavailable, hint });
    switch (spec.id) {
      case 'installed': {
        if (st.installed) return { spec, state: 'ok' };
        const action = installPrompt.value ? { label: t.net.checkActions.install, run: () => void promptInstall() } : undefined;
        return { spec, state: spec.weight === 'optional' ? 'na' : 'todo', pill: spec.weight === 'optional' ? t.net.checkPills.optional : undefined, action, hint: installNote() };
      }
      case 'fullscreen':
        return document.fullscreenEnabled || st.fullscreen ? ok(st.fullscreen, { label: t.net.checkActions.allow, run: enter }) : unavailable();
      case 'wakeLock':
        return nav.wakeLock ? ok(st.wakeLock, { label: t.net.checkActions.allow, run: enter }) : unavailable();
      case 'orientation':
        return orientationLock ? ok(st.orientation, { label: t.net.checkActions.allow, run: enter }) : unavailable();
      case 'fit': {
        const f = fitCheck(device.profile, size.w, size.h);
        return f.status === 'ok' ? { spec, state: 'ok' } : { spec, state: 'warn', pill: t.net.checkPills.bands, hint: t.net.checkHints.fitBands(f.screen, f.profile) };
      }
      case 'sound': {
        // Done once the tone has played: "Permitir" starts the audio output, which is not hearing it.
        const r = ok(sound, { label: t.net.checkActions.test, run: () => void playTestTone(muted).then(setSound) }, t.net.checkHints.sound);
        return spec.weight === 'optional' && r.state !== 'ok' ? { ...r, pill: t.net.checkPills.optional } : r;
      }
      case 'storage':
        if (persist === 'unavailable') return unavailable();
        return {
          spec,
          state: persist === 'ok' ? 'ok' : 'todo',
          action: persist === 'ok' ? undefined : { label: t.net.checkActions.ask, run: () => void navigator.storage.persist().then((p) => setPersist(p ? 'ok' : 'denied')) },
          hint: persist === 'denied' ? t.net.checkHints.denied : t.net.checkHints.storage,
        };
      case 'calibration':
        return calibrated
          ? { spec, state: 'ok', action: { label: t.net.checkActions.calibrate, run: onCalibrate } }
          : { spec, state: 'todo', pill: t.net.checkPills.optional, action: { label: t.net.checkActions.calibrate, run: onCalibrate }, hint: t.net.checkHints.calibration };
      case 'offline':
        return { spec, state: navigator.serviceWorker?.controller ? 'ok' : 'todo', hint: navigator.serviceWorker?.controller ? undefined : t.net.checkHints.offline };
      case 'inputLock':
        // Tested in a real full screen (2026-12-23): Windows still opens Start on its key, whatever the lock.
        return typeof nav.keyboard?.lock === 'function'
          ? ok(st.keyboardLock, { label: t.net.checkActions.test, run: enter }, windows ? t.net.checkHints.windowsKey : undefined)
          : unavailable(t.net.checkHints.inputLockFirefox);
      case 'noSleep':
        return { spec, state: 'na', pill: windows ? t.net.checkPills.windows : undefined, hint: t.net.checkHints.noSleep };
      case 'cursor':
        // The simulation hides the system's cursor on a monitor.
        return { spec, state: 'ok' };
    }
  };
  const rows = checksFor(device.type).map(row);
  // On a phone or a tablet the install note is read on screen, not as a tooltip a finger never shows.
  const installRow = rows.find((r) => r.spec.id === 'installed' && r.spec.weight !== 'optional' && r.state !== 'ok');
  return (
    <section class="sim-prep" aria-labelledby="sim-prep-title">
      <Head title={t.net.checksTitle} sub={sub} />
      {device.type === 'monitor' && (
        <ol class="sim-prep-steps">
          {t.net.monitorSteps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      )}
      <ul class="sim-checks">
        {rows.map((r) => (
          <li key={r.spec.id} class="sim-check-row" data-check={r.spec.id} data-state={r.state} title={r.hint}>
            <CheckIcon state={r.state} />
            <span class="sim-check-label">{t.net.checks[r.spec.id]}</span>
            {r.pill && <span class="sim-pill">{r.pill}</span>}
            {r.action && (
              <button type="button" class="sim-button" onClick={r.action.run} disabled={r.action.disabled} title={r.action.disabled ? r.hint : undefined}>
                {r.action.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      {installRow && (
        <p class="sim-notice" data-install-note>
          {installRow.hint}
        </p>
      )}
      <Nav onBack={onBack} onNext={onNext} />
    </section>
  );
}

/** What to do to install, and why: the browser's own prompt, its menu, or, once installed, to open the app. */
function installNote(): string {
  if (installedHere.value) return t.net.checkHints.openInstalled;
  return `${installPrompt.value ? t.net.checkHints.installReady : t.net.checkHints.installed} ${t.net.checkHints.installBack}`;
}

function CheckIcon({ state }: { state: RowState }) {
  return (
    <span class="sim-check-icon" data-state={state}>
      {state === 'ok' && (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7.5L5.5 11L12 3.5" stroke="currentColor" stroke-width="2" fill="none" />
        </svg>
      )}
      <span class="sim-visually-hidden">{t.net.checkState[state]}</span>
    </span>
  );
}

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}

function useBattery(): { level: number; charging: boolean } | null | undefined {
  // undefined while asking; null without the API (Firefox, Safari).
  const [b, setB] = useState<{ level: number; charging: boolean } | null | undefined>(undefined);
  useEffect(() => {
    const get = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
    if (!get) return setB(null);
    let battery: BatteryLike | null = null;
    const read = () => battery && setB({ level: battery.level, charging: battery.charging });
    void get.call(navigator).then(
      (x) => {
        battery = x;
        read();
        x.addEventListener('levelchange', read);
        x.addEventListener('chargingchange', read);
      },
      () => setB(null),
    );
    return () => {
      battery?.removeEventListener('levelchange', read);
      battery?.removeEventListener('chargingchange', read);
    };
  }, []);
  return b;
}

function Before({ actor, device, sub, onBack, onNext }: { actor: PreparingActor; device: RosterDevice; sub: string; onBack: () => void; onNext: () => void }) {
  const battery = useBattery();
  const marked = actor.marked.value;
  const list = battery === undefined ? null : beforeFor(device.type, isWindows(navigator.userAgent), battery !== null);
  const done = list ? list.filter((id) => marked.has(id)).length : 0;
  // The count reaches the operator's panel (AS).
  useEffect(() => {
    if (list) actor.checks.value = { done, of: list.length };
  }, [done, list?.length]);
  if (battery === undefined || !list) return <section class="sim-prep" aria-busy="true" />;
  const items = list;
  const low = battery && !battery.charging && battery.level < LOW_BATTERY;
  return (
    <section class="sim-prep" aria-labelledby="sim-prep-title">
      <Head title={t.net.beforeTitle} sub={sub} />
      <div class="sim-choices">
        {items.map((id) => (
          <label key={id} class="sim-choice" data-before={id}>
            <input type="checkbox" checked={marked.has(id)} onChange={(e) => actor.mark(id, e.currentTarget.checked)} />
            <span>{t.net.before[id]}</span>
          </label>
        ))}
      </div>
      {device.type !== 'monitor' && (
        <p class="sim-prep-battery">
          <span>{t.net.battery}</span>
          <span class="sim-mono" data-battery={battery ? Math.round(battery.level * 100) : 'none'}>
            {battery ? `${Math.round(battery.level * 100)} %${battery.charging ? ` · ${t.net.batteryCharging}` : ''}` : t.net.batteryUnavailable}
          </span>
        </p>
      )}
      {low && (
        <p role="alert" class="sim-notice sim-caution">
          {t.net.batteryLow}
        </p>
      )}
      <Nav onBack={onBack} onNext={onNext} />
    </section>
  );
}

/** Ready (N): the device and its scene; the round trip is on the connection line above. */
function Ready({ actor, device, returning = false, onBack, onEnter }: { actor: PreparingActor; device: RosterDevice; returning?: boolean; onBack: () => void; onEnter: () => void }) {
  const active = actor.active.value;
  const receiving = actor.receiving.value;
  const ready = actor.ready.value;
  // Three waits, each said (2026-12-28): the scene to arrive, then to be activated, then free to enter.
  const sceneId = active?.sceneId ?? actor.roster.value?.scene.id;
  const holds = sceneId !== undefined && actor.held.value[sceneId] !== undefined;
  const status = receiving
    ? t.net.receiving(receiving.total > 0 ? Math.floor((receiving.sent / receiving.total) * 100) : 0)
    : !ready
      ? holds && !active
        ? t.net.waitingActivation
        : t.net.waitingScene
      : active && !actor.plays.value
        ? t.net.notInScene(active.name)
        : actor.solo
          ? null
          : t.net.readyToEnter;
  return (
    <section class="sim-prep sim-prep-ready" aria-labelledby="sim-prep-title">
      <span class="sim-peer-dot" data-state="open" aria-hidden="true" />
      <h2 id="sim-prep-title">{device.name}</h2>
      <p class="sim-muted-text">{active?.name ?? actor.roster.value?.scene.name}</p>
      {status && (
        <p role="status" class="sim-muted-text sim-prep-status">
          {status}
        </p>
      )}
      {actor.updateAsked.value && <UpdateAsked />}
      <div class="sim-prep-nav">
        <button type="button" class="sim-button" onClick={onBack}>
          {t.net.back}
        </button>
        <button type="button" class="sim-button sim-primary sim-prep-enter" data-returning={returning || undefined} disabled={!ready || receiving !== null} onClick={onEnter}>
          {returning ? t.rejoin.enter : t.net.enterSimulation}
        </button>
      </div>
    </section>
  );
}

/** "Actualizar" from the central: look for a new version, and take it if there is one. */
function UpdateAsked() {
  const apply = pendingUpdate.value;
  useEffect(() => void checkForUpdate().catch(() => {}), []);
  return (
    <p role="alert" class="sim-notice sim-caution">
      <span>{t.net.updateAsked}</span>{' '}
      <button type="button" class="sim-button" onClick={() => (apply ? apply() : void checkForUpdate().catch(() => {}))}>
        {apply ? t.proj.updateNow : t.net.lookForUpdate}
      </button>
    </p>
  );
}
