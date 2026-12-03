// SPDX-License-Identifier: GPL-3.0-or-later
// Calibration of the device (board AK), on the device itself with a camera in
// front, in four steps: the real frame rate, flicker with a moving pattern,
// the correction of the image, and the profile. It opens from Preparar and
// from the operator's "Calibrar"; the profile is kept in the project by the
// central (or here until there is one). Each step can be done again.
import type { ComponentChildren, CSSProperties } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { KELVIN, sameScreen, type Calibration as Profile, type Device } from '@simulacrum/core';

type DeviceType = Device['type'];
import { t } from '../i18n.ts';
import { temperatureTint } from '../actor/shoot.tsx';
import { cleanShutters, measureFrames, refreshRates, SHUTTERS, type FrameMeasure } from './calibration.ts';

type Flicker = NonNullable<Profile['flicker']>;

export interface CalibrationDevice {
  id: string;
  name: string;
  type: DeviceType;
  calibration?: Profile | undefined;
}

const MEASURE_MS = 5000;

/** This screen in device pixels, as the profile records it. */
export function realScreen(type: DeviceType) {
  const dpr = globalThis.devicePixelRatio || 1;
  return { type, width: Math.round(screen.width * dpr), height: Math.round(screen.height * dpr) };
}

function Seg<T extends string | number>({ legend, value, options, onChange }: { legend: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <fieldset class="sim-cal-seg">
      <legend>{legend}</legend>
      <div>
        {options.map((o) => (
          <label key={String(o.value)} data-on={o.value === value || undefined}>
            <input type="radio" checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function CalibrationView({
  device,
  others,
  onSave,
  onClose,
  saved,
}: {
  device: CalibrationDevice;
  /** The other devices of the project, for a profile made on a screen like this one (AX). */
  others: readonly CalibrationDevice[];
  onSave: (profile: Profile) => void;
  onClose: () => void;
  /** What saving said: kept in the project, or only here. */
  saved: 'project' | 'here' | null;
}) {
  const [step, setStep] = useState(0);
  const start = device.calibration;
  const [frames, setFrames] = useState<FrameMeasure | null>(null);
  const [flicker, setFlicker] = useState<Flicker>(start?.flicker ?? { pattern: 'stripes', shutter: 50, refreshHz: null, result: 'none' });
  const [tested, setTested] = useState(start?.flicker !== undefined);
  const [kelvin, setKelvin] = useState(start?.colorTemperatureK ?? KELVIN.neutral);
  const [brightness, setBrightness] = useState(start?.brightness ?? 1);
  const here = realScreen(device.type);
  const match = start && sameScreen(start.screen, here) ? null : others.find((o) => o.calibration && sameScreen(o.calibration.screen, here));
  const profile = (): Profile => ({
    screen: { ...here, refreshHz: frames?.hz ?? start?.screen.refreshHz ?? 60 },
    frames: frames ? { dropped: frames.dropped, total: frames.total } : (start?.frames ?? { dropped: 0, total: 0 }),
    ...(tested ? { flicker } : {}),
    colorTemperatureK: kelvin,
    brightness,
  });
  const names = t.calib.steps;
  const footer = (
    <div class="sim-cal-nav">
      <button type="button" class="sim-button" disabled={step === 0} onClick={() => setStep(step - 1)}>
        {t.calib.back}
      </button>
      {step < 3 && (
        <button type="button" class="sim-button sim-primary" onClick={() => setStep(step + 1)}>
          {t.calib.next}
        </button>
      )}
    </div>
  );
  const panel = (children: ComponentChildren, style?: CSSProperties) => (
    <section class="sim-cal-panel" aria-label={t.calib.step(step + 1, names[step]!)} style={style}>
      <header>
        <h2>{t.calib.step(step + 1, names[step]!)}</h2>
        <span>{device.name}</span>
        <button type="button" class="sim-button" onClick={onClose}>
          {t.calib.close}
        </button>
      </header>
      {children}
      {footer}
    </section>
  );
  const [r, g, b] = temperatureTint(kelvin);
  return (
    <div class="sim-calibration" role="dialog" aria-modal="true" aria-label={t.calib.title} data-calibration-step={step + 1}>
      {step === 1 && <FlickerPattern pattern={flicker.pattern} />}
      {step === 2 && <TestChart />}
      {step === 2 && (
        <div aria-hidden="true" style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}>
          {kelvin !== KELVIN.neutral && <div style={{ position: 'absolute', inset: 0, background: `rgb(${r}, ${g}, ${b})`, mixBlendMode: 'multiply' }} />}
          {brightness < 1 && <div style={{ position: 'absolute', inset: 0, background: '#000', opacity: 1 - brightness }} />}
        </div>
      )}
      {step === 0 && panel(<FramesStep frames={frames} onMeasured={setFrames} />)}
      {step === 1 &&
        panel(
          <FlickerStep
            type={device.type}
            flicker={flicker}
            refreshHz={frames?.hz ?? start?.screen.refreshHz ?? null}
            onChange={(f) => {
              setFlicker(f);
              setTested(true);
            }}
          />,
          { position: 'fixed', left: '12px', right: '12px', bottom: '12px' },
        )}
      {step === 2 &&
        panel(
          <div class="sim-cal-fields" title={t.calib.correctionTip}>
            <label>
              <span>{t.calib.temperature}</span>
              <input type="range" min={KELVIN.min} max={KELVIN.max} step={100} value={kelvin} onInput={(e) => setKelvin(Number(e.currentTarget.value))} />
              <output>{t.calib.kelvin(kelvin)}</output>
            </label>
            <label>
              <span>{t.calib.brightness}</span>
              <input type="range" min={20} max={100} step={1} value={Math.round(brightness * 100)} onInput={(e) => setBrightness(Number(e.currentTarget.value) / 100)} />
              <output>{t.calib.percent(Math.round(brightness * 100))}</output>
            </label>
          </div>,
          { position: 'fixed', left: '12px', right: '12px', bottom: '12px' },
        )}
      {step === 3 &&
        panel(
          <>
            <dl class="sim-cal-kv">
              <dt>{t.calib.screen}</dt>
              <dd>{t.calib.screenValue(t.sc.types[device.type], here.width, here.height)}</dd>
              <dt>{t.calib.hz}</dt>
              <dd>{frames ? t.calib.hzValue(frames.hz) : start ? t.calib.hzValue(start.screen.refreshHz) : t.calib.notTested}</dd>
              <dt>{t.calib.dropped}</dt>
              <dd>{frames ? t.calib.droppedValue(frames.dropped, frames.total) : start ? t.calib.droppedValue(start.frames.dropped, start.frames.total) : t.calib.notTested}</dd>
              <dt>{t.calib.shutter}</dt>
              <dd>{tested ? t.calib.shutterValue(flicker.shutter) : t.calib.notTested}</dd>
              <dt>{t.calib.flicker}</dt>
              <dd>{tested ? t.calib.results[flicker.result] : t.calib.notTested}</dd>
              <dt>{t.calib.temperature}</dt>
              <dd>{t.calib.kelvin(kelvin)}</dd>
              <dt>{t.calib.brightness}</dt>
              <dd>{t.calib.percent(Math.round(brightness * 100))}</dd>
            </dl>
            <button type="button" class="sim-button sim-primary" data-save-profile onClick={() => onSave(profile())}>
              {t.calib.save}
            </button>
            {match?.calibration && (
              <button type="button" class="sim-button" title={t.calib.useOtherTip} onClick={() => onSave({ ...match.calibration! })}>
                {t.calib.useOther(match.name)}
              </button>
            )}
            {saved && (
              <p role="status" data-saved={saved}>
                {saved === 'project' ? t.calib.saved : t.calib.savedNoCentral}
              </p>
            )}
          </>,
        )}
    </div>
  );
}

/** Step 1: the intervals between frames for five seconds. */
function FramesStep({ frames, onMeasured }: { frames: FrameMeasure | null; onMeasured: (m: FrameMeasure | null) => void }) {
  const [running, setRunning] = useState(false);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const run = () => {
    setRunning(true);
    const intervals: number[] = [];
    let last = -1;
    const start = performance.now();
    const tick = (now: number) => {
      if (last >= 0) intervals.push(now - last);
      last = now;
      if (now - start < MEASURE_MS) raf.current = requestAnimationFrame(tick);
      else {
        setRunning(false);
        onMeasured(measureFrames(intervals));
      }
    };
    raf.current = requestAnimationFrame(tick);
  };
  return (
    <>
      <button type="button" class="sim-button" disabled={running} title={t.calib.measureTip} onClick={run} data-measure>
        {running ? t.calib.measuring : frames ? t.calib.measureAgain : t.calib.measure}
      </button>
      {frames && !running && (
        <dl class="sim-cal-kv" data-frames>
          <dt>{t.calib.hz}</dt>
          <dd>{t.calib.hzValue(frames.hz)}</dd>
          <dt>{t.calib.dropped}</dt>
          <dd>{t.calib.droppedValue(frames.dropped, frames.total)}</dd>
        </dl>
      )}
    </>
  );
}

/** Step 2: what the camera saw with the pattern moving, and the shutters that would not beat. */
function FlickerStep({ type, flicker, refreshHz, onChange }: { type: DeviceType; flicker: Flicker; refreshHz: number | null; onChange: (f: Flicker) => void }) {
  const set = (f: Partial<Flicker>) => onChange({ ...flicker, ...f });
  const rate = flicker.refreshHz ?? refreshHz;
  const clean = rate ? cleanShutters(rate) : [];
  return (
    <div class="sim-cal-fields">
      <Seg legend={t.calib.pattern} value={flicker.pattern} options={(['bars', 'stripes', 'patches'] as const).map((p) => ({ value: p, label: t.calib.patterns[p] }))} onChange={(pattern) => set({ pattern })} />
      <Seg legend={t.calib.shutter} value={flicker.shutter} options={SHUTTERS.map((x) => ({ value: x as number, label: t.calib.shutterValue(x) }))} onChange={(shutter) => set({ shutter })} />
      <Seg
        legend={t.calib.refresh}
        value={flicker.refreshHz ?? 0}
        options={[{ value: 0, label: t.calib.auto }, ...refreshRates(type).map((hz) => ({ value: hz, label: t.calib.hzValue(hz) }))]}
        onChange={(hz) => set({ refreshHz: hz === 0 ? null : hz })}
      />
      <Seg legend={t.calib.result} value={flicker.result} options={(['none', 'light', 'strong'] as const).map((r) => ({ value: r, label: t.calib.results[r] }))} onChange={(result) => set({ result })} />
      {flicker.result !== 'none' && clean.length > 0 && <p role="status">{t.calib.suggest(clean.map((x) => t.calib.shutterValue(x)).join(', '))}</p>}
    </div>
  );
}

const PATTERNS: Record<Flicker['pattern'], CSSProperties> = {
  bars: { background: 'repeating-linear-gradient(90deg, #fff 0 24px, #101216 24px 48px)', backgroundSize: '48px 100%' },
  stripes: { background: 'repeating-linear-gradient(180deg, #fff 0 26px, #101216 26px 52px)', backgroundSize: '100% 52px' },
  patches: { background: 'conic-gradient(#fff 25%, #101216 0 50%, #fff 0 75%, #101216 0)', backgroundSize: '64px 64px' },
};

/** A pattern that moves every frame: bands rolling through it in the camera mean flicker. */
function FlickerPattern({ pattern }: { pattern: Flicker['pattern'] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let n = 0;
    const tick = () => {
      n = (n + 2) % 256;
      if (el.current) el.current.style.backgroundPosition = pattern === 'bars' ? `${n}px 0` : pattern === 'stripes' ? `0 ${n}px` : `${n}px ${n}px`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pattern]);
  return <div ref={el} aria-hidden="true" data-pattern={pattern} style={{ position: 'fixed', inset: 0, ...PATTERNS[pattern] }} />;
}

/** Step 3: greys and colours to judge the correction against what the camera sees. */
function TestChart() {
  const greys = ['#ffffff', '#d9d9d9', '#b3b3b3', '#8c8c8c', '#666666', '#404040', '#1a1a1a', '#000000'];
  const colours = ['#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#e8b4a0'];
  return (
    <div aria-hidden="true" style={{ position: 'fixed', inset: 0, display: 'grid', gridTemplateRows: '1fr 1fr 2fr', background: '#808080' }}>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${greys.length}, 1fr)` }}>
        {greys.map((c) => (
          <span key={c} style={{ background: c }} />
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${colours.length}, 1fr)` }}>
        {colours.map((c) => (
          <span key={c} style={{ background: c }} />
        ))}
      </div>
      <div style={{ background: '#ffffff' }} />
    </div>
  );
}
