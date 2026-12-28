// SPDX-License-Identifier: GPL-3.0-or-later
// Línea de tiempo (boards J and M2). The scene clock of the previews on top:
// Iniciar, Parar, Reiniciar, the take it plays and Saltar a, with the time of
// the fiction at that instant. Below, one lane per device and one for the
// variables: the screens shown and the sounds playing follow from the flow
// and are read-only; the scene-time signals are the device's own rules, and
// are the only thing edited here (moved by dragging or with the arrows; the
// rest of the rule in the Inspector). Narrow, one lane at a time, chosen with
// chips, and the clock opens Saltar a.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { create, deriveSceneTimeline, fictionInstant, formatFictionTime, sceneTimeAt, update, type Participant, type Scene, type Timeline, type Value } from '@simulacrum/core';
import { browserClock } from '../ports/clock.ts';
import { t } from '../i18n.ts';
import type { EditorContext } from './panels.tsx';
import { findRule, parseClock } from './ruleModel.ts';
import { derivedCues, horizonFor, nudgeUs, sceneCues, snapUs, ticks, type Cue } from './timelineModel.ts';
import { clockTime } from './words.ts';
import { matches } from '../system/shortcuts.ts';

const S = 1_000_000;
/** Under this width the panel shows one lane at a time (board M2). */
const NARROW_PX = 560;
const NAME_PX = 140;
const VARIABLES = 'variables';

let gestures = 0;

/** Scene time of the previews, drawn every animation frame while the clock runs. */
function useSceneNow(ctx: EditorContext): number {
  const clock = ctx.rehearsal.clock.value;
  const [now, setNow] = useState(() => ctx.rehearsal.sceneNow());
  useEffect(() => {
    setNow(ctx.rehearsal.sceneNow());
    if (!clock.running) return;
    let raf = 0;
    const tick = () => {
      setNow(Math.max(0, sceneTimeAt(clock, browserClock.monotonic())));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clock]);
  return now;
}

function fictionAt(scene: Scene, us: number): string | null {
  try {
    return formatFictionTime(fictionInstant(scene.fiction, us), scene.locale);
  } catch {
    return null;
  }
}

const valueWords = (x: Value): string => (typeof x === 'boolean' ? (x ? t.yes : t.no) : String(x));

export function TimelinePanel({ ctx }: { ctx: EditorContext }) {
  const { store, rehearsal } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  void rehearsal.activeTakes.value;
  const takeId = rehearsal.takeId(project, scene.id);
  const take = scene.takes.find((x) => x.id === takeId);
  const horizon = horizonFor(scene, take);
  const version = store.previewVersion.value;
  // Derived again when the previews start again with the flow (after a pause in editing), not on every key.
  const derived = useMemo(() => deriveSceneTimeline(store.project.peek(), scene.id, takeId, horizon), [version, scene.id, takeId, horizon]);
  const now = useSceneNow(ctx);
  const running = rehearsal.clock.value.running;

  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const narrow = width > 0 && width < NARROW_PX;
  const [lane, setLane] = useState<string | null>(null);
  const shownLane = lane !== null && (lane === VARIABLES || scene.participants.some((p) => p.deviceId === lane)) ? lane : (scene.participants[0]?.deviceId ?? VARIABLES);
  const lanesWidth = Math.max(0, width - (narrow ? 0 : NAME_PX));
  const fitPx = lanesWidth > 0 ? lanesWidth / (horizon / S) : 8;
  const [zoom, setZoom] = useState<number | null>(null);
  const pxPerS = zoom ?? fitPx;
  const x = (us: number) => (us / S) * pxPerS;

  const over = take?.durationUs !== undefined && now > take.durationUs;
  const fiction = fictionAt(scene, now);

  const addSignal = () => {
    const deviceId = narrow && shownLane !== VARIABLES ? shownLane : store.deviceId.peek();
    if (!scene.participants.some((p) => p.deviceId === deviceId)) return;
    const id = store.ids.next();
    const atUs = snapUs(rehearsal.sceneNow());
    const ok = store.apply(create(store.project.peek(), { kind: 'participant', sceneId: scene.id, deviceId }, 'rule', { id, event: { type: 'sceneTime', atUs }, actions: [] }), undefined, { code: 'addSignal', params: { at: clockTime(atUs) } });
    if (ok) {
      store.setDevice(deviceId);
      store.select({ kind: 'rule', ruleId: id });
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(Math.min(400, Math.max(fitPx, pxPerS * (e.deltaY < 0 ? 1.25 : 0.8))));
  };

  // Two fingers on the lanes zoom them; the panel's own scroll pans.
  const pinch = useRef<{ d0: number; px0: number } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const onTouchPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    if (e.type === 'pointerdown') touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    else if (e.type === 'pointermove' && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    else touches.current.delete(e.pointerId);
    const pts = [...touches.current.values()];
    if (pts.length !== 2) {
      pinch.current = null;
      return;
    }
    const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
    if (!pinch.current) pinch.current = { d0: d, px0: pxPerS };
    else setZoom(Math.min(400, Math.max(fitPx, (pinch.current.px0 * d) / pinch.current.d0)));
  };

  const lanes = narrow ? (shownLane === VARIABLES ? [] : scene.participants.filter((p) => p.deviceId === shownLane)) : scene.participants;
  const showVariables = !narrow || shownLane === VARIABLES;

  // Board AL: K plays and stops the clock, G goes to Saltar a; only with the focus in the panel and not in a field.
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    const root = e.currentTarget as HTMLElement;
    if (matches(e, 'playClock')) {
      e.preventDefault();
      if (rehearsal.clock.peek().running) rehearsal.pause();
      else void rehearsal.start();
    } else if (matches(e, 'jumpTo')) {
      e.preventDefault();
      const field = root.querySelector<HTMLInputElement>('.sim-tl-jump');
      if (field) {
        field.focus();
        field.select();
      }
      else root.querySelector<HTMLButtonElement>('.sim-tl-clockbutton')?.click();
    }
  };

  return (
    <div class="sim-timeline" data-narrow={narrow || undefined} onKeyDown={onKey}>
      <ClockBar ctx={ctx} scene={scene} takeId={takeId} now={now} over={over} fiction={fiction} running={running} horizon={horizon} narrow={narrow} onAdd={addSignal} onFit={() => setZoom(null)} />
      {narrow && (
        <nav class="sim-tl-chips" aria-label={t.tl.lanes}>
          {scene.participants.map((p) => (
            <button key={p.deviceId} type="button" class="sim-chip" aria-pressed={shownLane === p.deviceId} onClick={() => setLane(p.deviceId)}>
              {project.devices.find((d) => d.id === p.deviceId)?.name ?? p.deviceId}
            </button>
          ))}
          <button type="button" class="sim-chip" aria-pressed={shownLane === VARIABLES} onClick={() => setLane(VARIABLES)}>
            {t.tl.variables}
          </button>
        </nav>
      )}
      <div ref={box} class="sim-tl-body" onWheel={onWheel} onPointerDown={onTouchPointer} onPointerMove={onTouchPointer} onPointerUp={onTouchPointer} onPointerCancel={onTouchPointer}>
        <div class="sim-tl-grid" style={{ width: `${(narrow ? 0 : NAME_PX) + x(horizon) + 24}px` }}>
          <Ruler ctx={ctx} horizon={horizon} pxPerS={pxPerS} x={x} now={now} narrow={narrow} />
          {lanes.map((p) => (
            <DeviceLane key={p.deviceId} ctx={ctx} participant={p} name={project.devices.find((d) => d.id === p.deviceId)?.name ?? p.deviceId} timeline={derived.devices[p.deviceId]} horizon={horizon} x={x} narrow={narrow} />
          ))}
          {showVariables && (
            <div class="sim-tl-lane sim-tl-vars" role="group" aria-label={t.tl.variables}>
              {!narrow && <div class="sim-tl-name">{t.tl.variables}</div>}
              <div class="sim-tl-track">
                {derived.variables.map((c, i) => {
                  const def = scene.variables.find((v) => v.id === c.variableId);
                  if (!def) return null;
                  return (
                    <span key={i} class="sim-tl-var" style={{ left: `${x(c.atUs)}px` }} title={clockTime(c.atUs)}>
                      {def.name} = {valueWords(c.value)}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
          <div class="sim-tl-playhead" aria-hidden="true" style={{ left: `${(narrow ? 0 : NAME_PX) + x(now)}px` }} />
        </div>
        {derived.truncated && <p class="sim-hint sim-tl-note">{t.tl.truncated(clockTime(horizon))}</p>}
      </div>
    </div>
  );
}

function ClockBar(props: { ctx: EditorContext; scene: Scene; takeId: string | null; now: number; over: boolean; fiction: string | null; running: boolean; horizon: number; narrow: boolean; onAdd(): void; onFit(): void }) {
  const { ctx, scene, takeId, now, over, fiction, running, narrow } = props;
  const { rehearsal } = ctx;
  const take = scene.takes.find((x) => x.id === takeId);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const jumpTo = (value: string): boolean => {
    const us = parseClock(value);
    if (us === null) {
      setBad(true);
      return false;
    }
    setBad(false);
    rehearsal.jump(us, rehearsal.clock.peek().running);
    return true;
  };
  const clock = (
    <span class={`sim-tl-clock${over ? ' sim-tl-over' : ''}`} title={over ? t.tl.overrun : undefined}>
      <span class="sim-mono">
        {clockTime(Math.floor(now / (S / 10)) * (S / 10))}
        {take?.durationUs !== undefined && <span class="sim-tl-dim"> / {clockTime(take.durationUs)}</span>}
      </span>
      {fiction && (
        <small class="sim-mono sim-tl-dim" title={t.tl.fiction}>
          {fiction}
        </small>
      )}
    </span>
  );
  const jumpField = (
    <input
      class="sim-input sim-mono sim-tl-jump"
      aria-label={t.tl.jumpTo}
      aria-invalid={bad || undefined}
      title={bad ? t.badTime : undefined}
      placeholder="00:00"
      value={text}
      onInput={(e) => setText((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (jumpTo(text) && narrow) setTyping(false);
        } else if (e.key === 'Escape' && narrow) {
          e.stopPropagation();
          setTyping(false);
        }
      }}
      onBlur={() => narrow && setTyping(false)}
      ref={(el) => {
        if (typing) el?.focus();
      }}
    />
  );
  return (
    <div class="sim-tl-bar" role="toolbar" aria-label={t.tl.clock}>
      {narrow ? (
        typing ? (
          jumpField
        ) : (
          <button type="button" class="sim-tl-clockbutton" aria-label={t.tl.clockJump(clockTime(now))} onClick={() => (setText(''), setBad(false), setTyping(true))}>
            {clock}
          </button>
        )
      ) : (
        clock
      )}
      <span class="sim-tl-actions">
        <button type="button" class="sim-button sim-primary" disabled={running} onClick={() => void rehearsal.start()}>
          {t.tl.start}
        </button>
        <button type="button" class="sim-button" disabled={!running} onClick={() => rehearsal.pause()}>
          {t.tl.pause}
        </button>
        <button type="button" class="sim-button" onClick={() => rehearsal.restart()}>
          {t.tl.restart}
        </button>
      </span>
      {scene.takes.length > 0 && (
        <select class="sim-input sim-tl-take" aria-label={t.tl.take} value={takeId ?? ''} onChange={(e) => rehearsal.setTake((e.target as HTMLSelectElement).value)}>
          {scene.takes.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      )}
      {(() => {
        // The take's notes, read only (2026-12-28): what to act, at hand while it plays; edited in Tomas.
        const notes = scene.takes.find((x) => x.id === takeId)?.notes?.trim();
        return notes ? (
          <details class="sim-tl-notes">
            <summary>{t.tl.notes}</summary>
            <p>{notes}</p>
          </details>
        ) : null;
      })()}
      {rehearsal.attempt.value && <span class="sim-tl-rec" title={t.tl.recordingTip}>{t.tl.recording(rehearsal.attempt.value.run)}</span>}
      <span class="sim-spacer" />
      {!narrow && (
        <label class="sim-tl-jumplabel">
          <span>{t.tl.jumpTo}</span>
          {jumpField}
        </label>
      )}
      <button type="button" class="sim-button" onClick={props.onAdd} title={t.tl.addSignalTip}>
        {t.tl.addSignal}
      </button>
      <button type="button" class="sim-button" onClick={props.onFit}>
        {t.tl.fit}
      </button>
    </div>
  );
}

/** The ruler: a slider over the take; a tap or a drag jumps the previews there. */
function Ruler({ ctx, horizon, pxPerS, x, now, narrow }: { ctx: EditorContext; horizon: number; pxPerS: number; x: (us: number) => number; now: number; narrow: boolean }) {
  const { rehearsal } = ctx;
  const ref = useRef<HTMLDivElement>(null);
  const [ghost, setGhost] = useState<number | null>(null);
  const at = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(horizon, snapUs(((e.clientX - r.left) / pxPerS) * S));
  };
  const jump = (us: number) => rehearsal.jump(us, rehearsal.clock.peek().running);
  return (
    <div class="sim-tl-lane sim-tl-rulerlane">
      {!narrow && <div class="sim-tl-name" />}
      <div
        ref={ref}
        class="sim-tl-ruler sim-mono"
        role="slider"
        tabIndex={0}
        aria-label={t.tl.ruler}
        aria-valuemin={0}
        aria-valuemax={Math.round(horizon / S)}
        aria-valuenow={Math.round(now / S)}
        aria-valuetext={clockTime(Math.round(now / S) * S)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setGhost(at(e));
        }}
        onPointerMove={(e) => ghost !== null && setGhost(at(e))}
        onPointerUp={(e) => {
          if (ghost === null) return;
          jump(at(e));
          setGhost(null);
        }}
        onPointerCancel={() => setGhost(null)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 5 * S : S;
          let to: number | null = null;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') to = now + step;
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') to = now - step;
          else if (e.key === 'Home') to = 0;
          else if (e.key === 'End') to = horizon;
          if (to === null) return;
          e.preventDefault();
          jump(Math.min(horizon, Math.max(0, Math.round(to / S) * S)));
        }}
      >
        {ticks(horizon, pxPerS).map((us) => (
          <span key={us} class="sim-tl-tick" style={{ left: `${x(us)}px` }}>
            {clockTime(us).replace(/^0(\d):/, '$1:')}
          </span>
        ))}
        {ghost !== null && <span class="sim-tl-ghost" style={{ left: `${x(ghost)}px` }} />}
      </div>
    </div>
  );
}

function DeviceLane({ ctx, participant, name, timeline, horizon, x, narrow }: { ctx: EditorContext; participant: Participant; name: string; timeline: Timeline | undefined; horizon: number; x: (us: number) => number; narrow: boolean }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const selection = store.selection.value;
  const selectedRule = selection?.kind === 'rule' && store.deviceId.value === participant.deviceId ? selection.ruleId : null;
  const screenName = (id: string) => participant.screens.find((s) => s.id === id)?.name ?? id;
  const mediaName = (id: string) => project.media.find((m) => m.id === id)?.name ?? id;
  const cues = sceneCues(participant);
  const derived = derivedCues(participant, timeline, horizon);
  return (
    <div class="sim-tl-lane" role="group" aria-label={name}>
      {!narrow && (
        <div class="sim-tl-name" title={name}>
          {name}
        </div>
      )}
      <div class="sim-tl-track">
        {timeline?.screens.map((span, i) => {
          const to = span.toUs ?? horizon;
          const open = span.toUs === null;
          return (
            <div
              key={i}
              class={`sim-tl-block${span.overlay ? ' sim-tl-overlay' : ''}${open ? ' sim-tl-open' : ''}`}
              style={{ left: `${x(span.fromUs)}px`, width: `${Math.max(2, x(to) - x(span.fromUs) - 2)}px` }}
              title={open ? t.tl.untilTouch(screenName(span.screenId), clockTime(span.fromUs)) : `${screenName(span.screenId)} · ${clockTime(span.fromUs)}–${clockTime(to)}`}
            >
              {screenName(span.screenId)}
            </div>
          );
        })}
        {timeline?.sounds.map((sound, i) => (
          <div key={`s${i}`} class="sim-tl-sound" style={{ left: `${x(sound.fromUs)}px`, width: `${Math.max(2, x(sound.toUs ?? horizon) - x(sound.fromUs))}px` }} title={t.tl.sound(mediaName(sound.mediaId))} />
        ))}
        {derived.map((c) => (
          <span key={`d${c.ruleId}${c.atUs}`} class="sim-tl-cue sim-tl-derived" style={{ left: `${x(c.atUs)}px` }} title={t.tl.screenTimeCue(screenName(c.screenId ?? ''), clockTime(c.atUs))}>
            <i aria-hidden="true" />
          </span>
        ))}
        {cues.map((c) => (
          <CueButton key={c.ruleId} ctx={ctx} cue={c} deviceId={participant.deviceId} deviceName={name} sceneId={scene.id} participant={participant} x={x} selected={selectedRule === c.ruleId} />
        ))}
      </div>
    </div>
  );
}

/** A scene-time signal: a tap selects it, a drag moves it (one step), the arrows nudge it. */
function CueButton({ ctx, cue, deviceId, deviceName, sceneId, participant, x, selected }: { ctx: EditorContext; cue: Cue; deviceId: string; deviceName: string; sceneId: string; participant: Participant; x: (us: number) => number; selected: boolean }) {
  const { store } = ctx;
  const drag = useRef<{ startX: number; from: number; moved: boolean; gesture: string } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const shown = at ?? cue.atUs;
  /** From the rule as it is now: two keys pressed before a redraw both count. */
  const move = (to: (current: number) => number, gesture: string) => {
    const now = store.scene.peek().participants.find((p) => p.deviceId === participant.deviceId) ?? participant;
    const found = findRule(sceneId, now, cue.ruleId);
    if (!found || found.site.rule.event.type !== 'sceneTime') return;
    const atUs = to(found.site.rule.event.atUs);
    if (atUs !== found.site.rule.event.atUs) store.apply(update(store.project.peek(), found.ref, { event: { ...found.site.rule.event, atUs } }), gesture);
  };
  const select = () => {
    store.setDevice(deviceId);
    store.select({ kind: 'rule', ruleId: cue.ruleId });
  };
  return (
    <button
      type="button"
      class={`sim-tl-cue${selected ? ' sim-tl-selected' : ''}`}
      style={{ left: `${x(shown)}px` }}
      aria-pressed={selected}
      aria-label={t.tl.cue(clockTime(shown), deviceName)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, from: cue.atUs, moved: false, gesture: `tl-${++gestures}` };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.startX;
        if (!d.moved && Math.abs(dx) < 4) return;
        d.moved = true;
        const pxPerS = x(S);
        setAt(snapUs(d.from + (dx / pxPerS) * S));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d?.moved && at !== null) {
          move(() => at, d.gesture);
          setAt(null);
          select();
        }
      }}
      onPointerCancel={() => {
        drag.current = null;
        setAt(null);
      }}
      onClick={select}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const by = nudgeUs(e.shiftKey) * (e.key === 'ArrowLeft' ? -1 : 1);
        move((current) => snapUs(current + by), `tl-key-${cue.ruleId}`);
      }}
    >
      <i aria-hidden="true" />
      <span>{clockTime(shown)}</span>
    </button>
  );
}
