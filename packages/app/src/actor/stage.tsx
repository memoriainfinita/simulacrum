// SPDX-License-Identifier: GPL-3.0-or-later
// The device's screen: the flow's screens at the device's own size, scaled to
// fit the real screen with letterbox, and over them the system layers (status
// bar, navigation, keyboard, notification), the brightness layer, the slate
// or idle screen and, on PC, the drawn cursor.
import type { ComponentChildren, CSSProperties } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatFictionDate, formatFictionTime, mediaPositions, notice, sceneTimeAt, type Component, type CursorIcon, type Device, type Part, type Screen, type SystemPack, type Transition as FlowTransition } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { Icon } from '../system/icons.tsx';
import { KeyboardView } from '../system/keyboard.tsx';
import { componentFor, PartView, type PartContext, type Slots } from '../system/part.tsx';
import { ElementView, type DrawContext } from './elements.tsx';
import { holeOver, isEmpty, larger, NO_INSETS, stageFit, type Insets } from './geometry.ts';
import { insets as realInsets, measuredHole, watchInsets } from './cutout.ts';
import type { ActorHost, Frame, Transition } from './host.ts';
import { useMediaUrl } from './media.ts';
import { role } from './styles.ts';
import { ShootLayers } from './shoot.tsx';
import encodeQR from 'qr';
import { themedPack } from '../system/tokens.ts';
import { fontVar, missingScripts, packFileUrl, usePackFonts } from '../system/fonts.ts';

/**
 * What the stage draws from: a device's host, or the clean video's frame
 * source (export), which plays no sounds and keeps its own clock for the flash.
 */
export type StageSource = Pick<ActorHost, 'ctx' | 'frame' | 'transition' | 'flash' | 'shoot' | 'slateNow' | 'raise'> & { sounds: { muted: boolean }; nowMs?: () => number };

export interface StageProps {
  host: StageSource;
  pack: SystemPack | null;
  files: MediaFiles;
  /** Element held down right now, drawn pressed. */
  pressed?: string | null;
  /** Key of the emulated keyboard held down ("row:col"). */
  pressedKey?: string | null;
  /** The notification is held down. */
  notificationPressed?: boolean;
  /** Fits the box it is put in (a preview in the editor), not the whole window. */
  contained?: boolean;
  /**
   * The clean video (board T): only what the fiction draws, at the device's
   * own size and scale 1, without the shooting layers or the slate; videos
   * are put at the frame's instant and reported to `seeks`.
   */
  clean?: { seeks: Set<Promise<void>> };
}

const noFiles: MediaFiles = { url: async () => { throw new Error('none'); } };
const isTypingElement = (el: { type: string }) => el.type === 'field' || el.type === 'conversation';

/** Size of the real screen in CSS pixels, kept up to date; or of the box, when contained. */
function useViewport(box: { current: HTMLElement | null }, contained: boolean): { w: number; h: number } {
  const [size, setSize] = useState({ w: contained ? 0 : innerWidth, h: contained ? 0 : innerHeight });
  useLayoutEffect(() => {
    const el = box.current;
    if (!contained || !el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [contained]);
  useEffect(() => {
    if (contained) return;
    const on = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener('resize', on);
    screen.orientation?.addEventListener?.('change', on);
    return () => {
      removeEventListener('resize', on);
      screen.orientation?.removeEventListener?.('change', on);
    };
  }, [contained]);
  return size;
}

export function Stage(props: StageProps) {
  const { host } = props;
  const frame = host.frame.value;
  const theme = frame?.view.theme ?? null;
  const themed = useMemo(() => (props.pack ? themedPack(props.pack, theme) : { pack: null, available: true }), [props.pack, theme]);
  const pack = themed.pack;
  useEffect(() => {
    if (!themed.available && theme !== null) host.raise(notice('themeUnavailable', { theme, systemId: host.ctx.device.profile.systemId }));
  }, [themed.available, theme]);
  usePackFonts(props.pack, props.files);
  useEffect(() => {
    const missing = props.pack ? missingScripts(props.pack, host.ctx.locale) : [];
    if (missing.length > 0) host.raise(notice('fontMissing', { systemId: host.ctx.device.profile.systemId, locale: host.ctx.locale, scripts: missing.join(',') }));
  }, [props.pack, host.ctx.locale]);
  const box = useRef<HTMLDivElement>(null);
  const vp = useViewport(box, props.contained ?? false);
  const device = host.ctx.device;
  const { width: W, height: H } = device.profile;
  // On the device itself, the real screen's cutout (2026-12-21); in the editor and the clean video, the one it measured.
  const onDevice = !props.contained && !props.clean;
  useEffect(() => (onDevice ? watchInsets() : undefined), [onDevice]);
  const ins = onDevice ? realInsets.value : NO_INSETS;
  const f = props.clean ? { x: 0, y: 0, scale: 1 } : stageFit(W, H, vp.w, vp.h, ins, device.profile.fitSafeArea === true);
  const hole = onDevice ? holeOver(W, H, vp.w, vp.h, f, ins) : (device.cutout ?? NO_INSETS);
  const holeKey = `${hole.top},${hole.right},${hole.bottom},${hole.left}`;
  useEffect(() => {
    if (onDevice && vp.w > 0) measuredHole.value = hole;
  }, [onDevice, holeKey, vp.w > 0]);
  const letterbox = device.profile.letterbox === 'system' ? role(pack, 'color.background', '#000') : '#000';
  return (
    <div
      ref={box}
      data-stage
      style={{
        position: props.contained ? 'absolute' : 'fixed',
        inset: 0,
        background: letterbox,
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
        // On the device itself the system's cursor would be filmed: a PC draws its own, a monitor shows none.
        cursor: !props.contained && (device.type === 'pc' || device.type === 'monitor') ? 'none' : undefined,
      }}
    >
      <div
        data-device={device.id}
        dir={frame?.view.direction ?? 'ltr'}
        lang={host.ctx.locale}
        style={{ ...fontVar(pack, host.ctx.locale), position: 'absolute', left: 0, top: 0, width: `${W}px`, height: `${H}px`, transformOrigin: '0 0', transform: `translate(${f.x}px, ${f.y}px) scale(${f.scale})`, overflow: 'hidden', background: role(pack, 'color.background', '#000') }}
      >
        {frame && <DeviceScreen {...props} pack={pack} frame={frame} hole={hole} />}
        {props.contained && !isEmpty(hole) && <CutoutMarks hole={hole} />}
      </div>
      {frame && !props.clean && <ShootLayers ctx={host.ctx} files={props.files} state={host.shoot.value} slate={frame.view.slate || host.slateNow.value} />}
    </div>
  );
}

/** Progress 0..1 of a transition at a scene instant, and its kind. */
function progress(t: Transition, pack: SystemPack | null, sceneUs: number): { p: number; flow: FlowTransition } {
  const flow: FlowTransition = t.transition === 'system' ? (pack?.tokens.motion.transition ?? { type: 'none' }) : t.transition;
  if (flow.type === 'none' || flow.durationUs <= 0) return { p: 1, flow };
  return { p: Math.max(0, Math.min(1, (sceneUs - t.atUs) / flow.durationUs)), flow };
}

const ease = (p: number) => 1 - Math.pow(1 - p, 3);

/** CSS that places a screen entering (p 0→1) or leaving (p 1→0) with a transition. */
function moving(flow: FlowTransition, p: number, W: number, H: number): CSSProperties {
  if (flow.type === 'fade') return { opacity: p };
  if (flow.type === 'slide') {
    const q = 1 - ease(p);
    const d = flow.direction;
    const x = d === 'left' ? W * q : d === 'right' ? -W * q : 0;
    const y = d === 'up' ? H * q : d === 'down' ? -H * q : 0;
    return { transform: `translate(${x}px, ${y}px)` };
  }
  return {};
}

/** In the editor's preview: what the camera's cutout of the real device covers (2026-12-21). */
export function CutoutMarks({ hole }: { hole: Insets }) {
  const band = { position: 'absolute', background: 'repeating-linear-gradient(45deg, rgb(220 40 40 / 0.45) 0 6px, rgb(0 0 0 / 0.45) 6px 12px)', pointerEvents: 'none' } as const;
  return (
    <div data-cutout aria-hidden="true">
      {hole.top > 0 && <div style={{ ...band, left: 0, right: 0, top: 0, height: `${hole.top}px` }} />}
      {hole.bottom > 0 && <div style={{ ...band, left: 0, right: 0, bottom: 0, height: `${hole.bottom}px` }} />}
      {hole.left > 0 && <div style={{ ...band, left: 0, top: 0, bottom: 0, width: `${hole.left}px` }} />}
      {hole.right > 0 && <div style={{ ...band, right: 0, top: 0, bottom: 0, width: `${hole.right}px` }} />}
    </div>
  );
}

function DeviceScreen({ host, pack, files, frame, pressed, pressedKey, notificationPressed, clean, hole = NO_INSETS }: StageProps & { frame: Frame; hole?: Insets }) {
  const { ctx } = host;
  const { state, view, centralUs } = frame;
  const device = ctx.device;
  const { width: W, height: H } = device.profile;
  // The system layers keep their content clear of the profile's bars and of the real camera's cutout.
  const safeArea = larger(device.profile.safeArea, hole);
  const playing = state.clock.running && sceneTimeAt(state.clock, centralUs) >= 0;
  const d: DrawContext = {
    ctx,
    state,
    centralUs,
    pack,
    files,
    playing,
    videos: new Map(mediaPositions(state, centralUs).videos.map((v) => [v.elementId, { offsetUs: v.offsetUs, loop: v.loop }])),
    pressed: pressed ?? null,
    muted: host.sounds.muted,
    ...(clean ? { seeks: clean.seeks } : {}),
    fiction: view.fiction,
    raise: (n) => host.raise(n),
  };
  const screenOf = (id: string | null) => (id === null ? undefined : ctx.screens.get(id));
  const base = screenOf(view.screenId);
  const popup = screenOf(view.popupId);

  // Transition in progress against the scene clock.
  const last = host.transition.value;
  const t = last && last.run === state.run ? last : null;
  let under: Screen | undefined;
  let leaving: Screen | undefined;
  let enterCss: CSSProperties = {};
  let popupCss: CSSProperties = {};
  let leavingCss: CSSProperties = {};
  if (t) {
    const { p, flow } = progress(t, pack, view.sceneUs);
    if (p < 1) {
      if (!t.overlay && t.to === view.screenId) {
        under = screenOf(t.from);
        enterCss = moving(flow, p, W, H);
      } else if (t.overlay && !t.closing && t.to === view.popupId) {
        popupCss = moving(flow, p, W, H);
      } else if (t.overlay && t.closing && view.popupId === null) {
        leaving = screenOf(t.from);
        leavingCss = moving(flow, 1 - p, W, H);
      }
    }
  }

  const slots: Slots = {
    time: view.fiction.time,
    date: view.fiction.date,
    battery: num(state.vars.values['system:battery'], 100),
    signal: num(state.vars.values['system:signal'], 4),
    wifi: num(state.vars.values['system:wifi'], 3),
    carrier: ctx.scene.fiction.carrier,
  };
  const partCtx: PartContext | null = pack ? { pack, slots, states: new Set(), packFile: (p) => packFileUrl(p, files) } : null;
  const type = device.type;
  const bar = pack ? componentFor(pack, 'statusBar', type) : null;
  const nav = pack ? componentFor(pack, 'navigation', type) : null;
  const kb = pack ? componentFor(pack, 'keyboard', type) : null;

  const focus = state.focus === null ? undefined : ctx.elements.get(state.focus);
  const showKeyboard = device.simulation.emulatedKeyboard && focus !== undefined && isTypingElement(focus.element) && !view.preRoll;
  // As a phone resizes the app above its keyboard: the screens move up just
  // enough for the focused element to end above the keyboard. A conversation
  // is the app's own chat: it gets shorter instead, and its header stays.
  const kbRef = useRef<HTMLDivElement>(null);
  const [kbHeight, setKbHeight] = useState(0);
  useLayoutEffect(() => {
    const h = showKeyboard ? (kbRef.current?.offsetHeight ?? 0) : 0;
    if (h !== kbHeight) setKbHeight(h);
  });
  const over = showKeyboard && focus ? Math.max(0, focus.element.frame.y + focus.element.frame.h + 8 - (H - safeArea.bottom - kbHeight)) : 0;
  const shrinks = focus?.element.type === 'conversation';
  const lift = shrinks ? 0 : over;
  const dk: DrawContext = shrinks && over > 0 ? { ...d, keyboardCover: { elementId: focus.element.id, px: over } } : d;

  if (view.preRoll) {
    return view.slate ? <Slate host={host} frame={frame} d={d} /> : <IdleScreen host={host} frame={frame} pack={pack} files={files} />;
  }
  if (!clean && host.slateNow.value) return <Slate host={host} frame={frame} d={d} />;

  return (
    <>
      <div data-screens style={{ position: 'absolute', inset: 0, transform: lift ? `translateY(${-lift}px)` : undefined }}>
      {under && <ScreenView screen={under} d={dk} />}
      {base && <ScreenView screen={base} d={dk} style={enterCss} />}
      {leaving && <ScreenView screen={leaving} d={dk} style={leavingCss} />}
      {popup && <ScreenView screen={popup} d={dk} style={popupCss} />}
      </div>
      {bar && partCtx && (
        <div
          data-system="statusBar"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            // Under a cutout the bar grows as a real phone's: its content below the hole, never shorter than the profile's.
            ...(hole.top > 0 ? { minHeight: `${device.profile.safeArea.top}px`, paddingTop: `${hole.top}px`, boxSizing: 'border-box' } : { height: `${Math.max(safeArea.top, 0)}px` }),
            paddingLeft: hole.left > 0 ? `${hole.left}px` : undefined,
            paddingRight: hole.right > 0 ? `${hole.right}px` : undefined,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            pointerEvents: 'none',
          }}
        >
          <PartView part={bar.root} ctx={partCtx} />
        </div>
      )}
      {showKeyboard && kb && partCtx && (
        <div ref={kbRef} data-system="keyboard" style={{ position: 'absolute', left: 0, right: 0, bottom: `${safeArea.bottom}px` }}>
          <KeyboardView component={kb} ctx={partCtx} locale={ctx.locale} pressed={pressedKey ?? null} />
        </div>
      )}
      {nav && partCtx && safeArea.bottom > 0 && (
        <div data-system="navigation" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${safeArea.bottom}px`, display: 'flex', flexDirection: 'column', justifyContent: 'center', pointerEvents: 'none' }}>
          <PartView part={nav.root} ctx={partCtx} />
        </div>
      )}
      {view.notification && pack && partCtx && (
        <NotificationLayer host={host} frame={frame} pack={pack} files={files} base={partCtx} pressed={notificationPressed ?? false} area={safeArea} />
      )}
      <Flash host={host} frame={frame} />
      {type === 'pc' && view.pointer && <Cursor host={host} frame={frame} component={pack ? componentFor(pack, 'cursor', type) : null} partCtx={partCtx} />}
      {view.brightness < 1 && <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: '#000', opacity: 1 - Math.max(0, view.brightness), pointerEvents: 'none' }} />}
    </>
  );
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback);

export function ScreenView({ screen, d, style }: { screen: Screen; d: DrawContext; style?: CSSProperties }) {
  const bg = useMediaUrl(d.ctx, d.files, screen.backgroundMediaId);
  usePackFonts(d.pack, d.files);
  const overlay = screen.kind === 'overlay';
  return (
    <section
      data-screen={screen.id}
      aria-label={screen.name}
      style={{
        ...fontVar(d.pack, d.ctx.locale),
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background: overlay ? 'transparent' : role(d.pack, 'color.background', '#000'),
        ...(bg ? { backgroundImage: `url("${bg}")`, backgroundSize: '100% 100%' } : {}),
        ...style,
      }}
    >
      {screen.elements.map((el) => (
        <ElementView key={el.id} el={el} screenId={screen.id} d={d} />
      ))}
    </section>
  );
}

function NotificationLayer({ host, frame, pack, files, base, pressed, area }: { host: StageSource; frame: Frame; pack: SystemPack; files: MediaFiles; base: PartContext; pressed: boolean; area: Insets }) {
  const n = frame.view.notification!;
  const shownAt = frame.state.notification?.shownAtUs ?? frame.view.sceneUs;
  const icon = useMediaUrl(host.ctx, files, n.iconMediaId);
  const component = componentFor(pack, 'notification', host.ctx.device.type);
  if (!component) return null;
  const enter = component.enter;
  let css: CSSProperties = {};
  if (enter && enter.durationUs > 0) {
    const p = ease(Math.max(0, Math.min(1, (frame.view.sceneUs - shownAt) / enter.durationUs)));
    css =
      enter.from === 'fade'
        ? { opacity: p }
        : { transform: `translate${enter.from === 'left' || enter.from === 'right' ? 'X' : 'Y'}(${(enter.from === 'top' || enter.from === 'left' ? -1 : 1) * (1 - p) * 120}%)` };
  }
  const ctx: PartContext = { ...base, slots: { ...base.slots, app: n.app, title: n.title, text: n.text, icon }, states: new Set(pressed ? ['pressed'] : []) };
  return (
    <div
      data-target="notification"
      role="alert"
      style={{ position: 'absolute', left: `${area.left + 8}px`, right: `${area.right + 8}px`, top: `${area.top + 4}px`, ...css }}
    >
      <PartView part={component.root} ctx={ctx} />
    </div>
  );
}

/**
 * Visible answer to a touch where nothing is defined (AH "toque sin definir").
 * `frame` is there to redraw it every frame: a component that reads signals
 * is only redrawn when its props or those signals change, and the fade does not.
 */
function Flash({ host }: { host: StageSource; frame: Frame }) {
  const f = host.flash.value;
  if (!f) return null;
  // The device's flash length (AH); a touch zone's flash lasts the same.
  const ms = host.ctx.device.simulation.flashUs / 1000;
  const age = (host.nowMs?.() ?? performance.now()) - f.atMs;
  if (age > ms) return null;
  const p = age / ms;
  return (
    <div
      aria-hidden="true"
      style={{ position: 'absolute', left: `${f.x - 24}px`, top: `${f.y - 24}px`, width: '48px', height: '48px', borderRadius: '50%', background: '#fff', opacity: 0.35 * (1 - p), transform: `scale(${0.6 + p * 0.8})`, pointerEvents: 'none' }}
    />
  );
}

/** Where each cursor shape points, in its icon's 16 × 16 drawing. */
const CURSOR_HOT: Record<CursorIcon, { x: number; y: number }> = { arrow: { x: 3, y: 3 }, hand: { x: 6, y: 2 }, textCursor: { x: 8, y: 8 }, wait: { x: 8, y: 8 } };
/** A thin dark outline, so the cursor reads over any screen: the pack's format has no shadows. */
const CURSOR_OUTLINE = 'drop-shadow(0 0 1px #000) drop-shadow(0 1px 1px #000)';

/** The icon part that takes the cursor's shape, if the component has one. */
function cursorPart(part: Part): Part | null {
  if (part.kind === 'icon' && typeof part.icon === 'object') return part;
  for (const c of part.children ?? []) {
    const found = cursorPart(c);
    if (found) return found;
  }
  return null;
}

/**
 * PC: the cursor drawn by the runtime, so it is in the frame and in the clean video.
 * The pack's cursor component when it has one (its icon part with the slot `cursor`
 * takes the shape for the pointer's state), else the runtime's own.
 */
function Cursor({ host, frame, component, partCtx }: { host: StageSource; frame: Frame; component: Component | null; partCtx: PartContext | null }) {
  const p = frame.view.pointer!;
  const hover = frame.view.hover === null ? undefined : host.ctx.elements.get(frame.view.hover)?.element;
  const icon: CursorIcon = hover?.type === 'field' || hover?.type === 'conversation' ? 'textCursor' : hover && hover.rules.length > 0 ? 'hand' : 'arrow';
  const hot = CURSOR_HOT[icon];
  const ref = useRef<HTMLDivElement>(null);
  const slotPart = component ? cursorPart(component.root) : null;
  // The component's hot spot: the shape's point inside its icon part, wherever the pack puts that part.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !component) return;
    const iconEl = slotPart ? box.querySelector<HTMLElement>(`[data-part="${slotPart.id}"]`) : null;
    const outer = box.getBoundingClientRect();
    const r = iconEl?.getBoundingClientRect() ?? outer;
    const scale = outer.width > 0 ? box.offsetWidth / outer.width : 1;
    const x = (r.left - outer.left) * scale + (hot.x / 16) * r.width * scale;
    const y = (r.top - outer.top) * scale + (hot.y / 16) * r.height * scale;
    box.style.transform = `translate(${-x}px, ${-y}px)`;
  });
  if (component && partCtx) {
    return (
      <div ref={ref} data-cursor={icon} data-cursor-pack aria-hidden="true" style={{ position: 'absolute', left: `${p.x}px`, top: `${p.y}px`, filter: CURSOR_OUTLINE, pointerEvents: 'none' }}>
        <PartView part={component.root} ctx={{ ...partCtx, slots: { ...partCtx.slots, cursor: icon } }} />
      </div>
    );
  }
  return (
    <div data-cursor={icon} aria-hidden="true" style={{ position: 'absolute', left: `${p.x - hot.x * 1.5}px`, top: `${p.y - hot.y * 1.5}px`, width: '24px', height: '24px', color: '#fff', filter: CURSOR_OUTLINE, pointerEvents: 'none' }}>
      <Icon name={icon} />
    </div>
  );
}

/** Pre-roll on a device that draws the slate: take, run and device, to sync the recording in post. */
function Slate({ host, frame, d }: { host: StageSource; frame: Frame; d: DrawContext }) {
  const { ctx } = host;
  const slate = ctx.scene.slate;
  const take = ctx.scene.takes.find((t) => t.id === frame.state.takeId);
  const text = [take?.name ?? frame.state.takeId ?? '—', `R${frame.state.run}`, ctx.device.name].join(' · ');
  const qr = slateQr(slateCode(ctx.scene.id, frame.state.takeId, frame.state.run, ctx.device.id));
  const { width: W, height: H } = ctx.device.profile;
  const short = Math.min(W, H);
  if (slate.layout === 'corner') {
    // The flow's first screen, still, around the code; the code never under 15 % of the short side.
    const side = Math.round(Math.max(0.15, slate.size) * short);
    const first = ctx.screens.get(frame.view.screenId);
    return (
      <>
        {first && <ScreenView screen={first} d={d} />}
        <div data-slate="corner" role="img" aria-label={text} style={{ position: 'absolute', right: '12px', bottom: '12px', width: `${side}px`, height: `${side}px`, background: '#fff' }} dangerouslySetInnerHTML={{ __html: qr }} />
      </>
    );
  }
  const side = Math.round(short * 0.6);
  return (
    <div data-slate="full" style={{ position: 'absolute', inset: 0, background: '#fff', color: '#000', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: `${Math.round(short * 0.04)}px` }}>
      <div role="img" aria-label={text} style={{ width: `${side}px`, height: `${side}px` }} dangerouslySetInnerHTML={{ __html: qr }} />
      <span style={{ font: `700 ${Math.round(short * 0.07)}px ui-monospace, monospace` }}>{text}</span>
      <span style={{ font: `400 ${Math.round(short * 0.04)}px system-ui, sans-serif` }}>{ctx.scene.name}</span>
    </div>
  );
}

/**
 * What the slate's code says, for post to line the recording up with the
 * input log and the clean video: scene, take, run and device. Its last frame
 * is 00:00 of the scene clock.
 */
export function slateCode(sceneId: string, takeId: string | null, run: number, deviceId: string): string {
  const q = new URLSearchParams({ s: sceneId, t: takeId ?? '', r: String(run), d: deviceId });
  return `simulacrum:slate?${q.toString()}`;
}

/** The QR as SVG filling its box, black on white with a one-module border. */
function slateQr(code: string): string {
  return encodeQR(code, 'svg', { ecc: 'medium', border: 1 }).replace('<svg ', '<svg width="100%" height="100%" shape-rendering="crispEdges" ');
}

/**
 * A device out of the active scene (board BB): its rest screen, black or the
 * pack's lock screen with the local time, full screen and without a scene.
 */
export function RestView({ device, pack, locale }: { device: Pick<Device, 'idleScreen' | 'type'> | null; pack: SystemPack | null; locale: string }) {
  const [now, setNow] = useState(() => new Date());
  usePackFonts(pack, noFiles);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!device || device.idleScreen === 'black') return <div data-idle="black" style={{ position: 'fixed', inset: 0, background: '#000' }} />;
  const lock = pack ? componentFor(pack, 'lockScreen', device.type) : null;
  const slots: Slots = {
    // Fiction instants are wall time written as UTC: the local wall time, written so.
    time: formatFictionTime(now.getTime() - now.getTimezoneOffset() * 60_000, locale),
    date: formatFictionDate(now.getTime() - now.getTimezoneOffset() * 60_000, locale),
  };
  if (lock && pack) {
    return (
      <div data-idle="lock" lang={locale} style={{ ...fontVar(pack, locale), position: 'fixed', inset: 0 }}>
        <PartView part={lock.root} ctx={{ pack, slots, states: new Set(), packFile: (p) => packFileUrl(p, noFiles) }} />
      </div>
    );
  }
  return (
    <div data-idle="lock" style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '18%', gap: '4px', background: role(pack, 'color.background', '#000'), color: role(pack, 'color.text', '#fff') }}>
      <span style={{ font: role(pack, 'typography.clock', '500 44px system-ui') }}>{slots.time}</span>
      <span style={{ font: role(pack, 'typography.body', '16px system-ui') }}>{slots.date}</span>
    </div>
  );
}

/** Pre-roll on a device that does not draw the slate: black or the lock screen. */
function IdleScreen({ host, frame, pack, files }: { host: StageSource; frame: Frame; pack: SystemPack | null; files: MediaFiles }) {
  if (host.ctx.device.idleScreen === 'black') return <div data-idle="black" style={{ position: 'absolute', inset: 0, background: '#000' }} />;
  const lock = pack ? componentFor(pack, 'lockScreen', host.ctx.device.type) : null;
  const slots: Slots = { time: frame.view.fiction.time, date: frame.view.fiction.date };
  if (lock && pack) {
    return (
      <div data-idle="lock" style={{ position: 'absolute', inset: 0 }}>
        <PartView part={lock.root} ctx={{ pack, slots, states: new Set(), packFile: (p) => packFileUrl(p, files) }} />
      </div>
    );
  }
  // The pack has no lock screen: the clock and the date on its background.
  return (
    <div data-idle="lock" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '18%', gap: '4px', background: role(pack, 'color.background', '#000'), color: role(pack, 'color.text', '#fff') }}>
      <span style={{ font: role(pack, 'typography.clock', '500 44px system-ui') }}>{slots.time}</span>
      <span style={{ font: role(pack, 'typography.body', '16px system-ui') }}>{slots.date}</span>
    </div>
  );
}
