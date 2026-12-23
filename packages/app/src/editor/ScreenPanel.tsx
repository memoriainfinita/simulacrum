// SPDX-License-Identifier: GPL-3.0-or-later
// The screen editor (boards G and H): the screens and the layers of the open
// one, a toolbar with Construir and Sobre imagen, and the screen drawn with
// the actor's own code under an editing layer with the selection, its
// handles, guides and the touch zones. The selected element's detail is in
// the shared Inspector. Coordinates are the device profile's pixels.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  create,
  createContext,
  createDeviceState,
  duplicate,
  frameView,
  move,
  remove,
  renewIds,
  update,
  type EditLabel,
  type Element,
  type Participant,
  type PlacedRole,
  type Screen,
  type SystemPack,
} from '@simulacrum/core';
import { CutoutMarks, ScreenView } from '../actor/stage.tsx';
import { underHole } from '../actor/geometry.ts';
import type { DrawContext } from '../actor/elements.tsx';
import { role as packRole } from '../actor/styles.ts';
import { componentFor } from '../system/part.tsx';
import { matches } from '../system/shortcuts.ts';
import { t } from '../i18n.ts';
import { addScreen } from './MapPanel.tsx';
import type { EditorContext } from './panels.tsx';
import { Picker, type PickerItem } from './Picker.tsx';
import {
  HANDLES,
  layerTarget,
  MIN_SIDE,
  nearFirst,
  needsMedium,
  newElement,
  PALETTE,
  pastedFrame,
  resizeFrame,
  scalePoints,
  snapMove,
  zoneFromPoints,
  type ElementType,
  type Frame,
  type Guides,
  type Handle,
  type Point,
} from './screenModel.ts';
import { elementName } from './words.ts';

const PLACED_ROLES: readonly PlacedRole[] = ['call', 'lockScreen', 'dialog', 'appIcon', 'window', 'menu', 'desktop', 'taskbar'];

/** On-screen pixels that count as a drag rather than a tap. */
const DRAG_START = 4;
/** Screen pixels under which an element is moved from anywhere inside it. */
const SMALL_BOX = 28;
/** On-screen pixels within which a moved element sticks to a guide. */
const SNAP = 6;

let gestures = 0;
const nextGesture = (what: string) => `screen-${what}-${++gestures}`;

/** What Ctrl+C keeps for Ctrl+V: one element, in this session, for any screen of the same device. */
let clipboard: { deviceId: string; screenId: string; element: Element } | null = null;

/** How an element is called in the layers and on its box: its name, or its type and what it shows. */
export const layerLabel = (el: Element): string => elementName(el, t);

interface Refs {
  sceneId: string;
  deviceId: string;
  screenId: string;
}

const elementRef = (r: Refs, elementId: string) => ({ kind: 'element' as const, ...r, elementId });
const screenRef = (r: Refs) => ({ kind: 'screen' as const, ...r });
const label = (code: string, el: Element): EditLabel => ({ code, params: { kind: 'element', id: el.id, name: layerLabel(el) } });

function drawContext(project: Parameters<typeof createContext>[0], sceneId: string, deviceId: string, screen: Screen, pack: SystemPack | null, files: DrawContext['files']): DrawContext | null {
  try {
    const ctx = createContext(project, sceneId, deviceId);
    const state = createDeviceState(ctx, { mode: 'preview', autoStart: false, startScreenId: screen.id, centralUs: 0 });
    // The editor shows every message of a conversation, not the ones that have arrived at second 0.
    const st = (state.screenStates[screen.id] ??= { typed: {}, scroll: {}, conversations: {} });
    for (const el of screen.elements) {
      if (el.type === 'conversation') st.conversations[el.id] = { revealed: el.items.length, lastAtUs: 0, started: true, pending: null };
    }
    const view = frameView(ctx, state, 0);
    return { ctx, state, centralUs: 0, pack, files, playing: false, videos: new Map(), fiction: view.fiction, raise: () => {}, muted: true, pressed: null };
  } catch {
    return null;
  }
}

export function ScreenPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const participant = store.participant.value;
  const screenId = store.openScreen.value;
  const screen = participant?.screens.find((s) => s.id === screenId) ?? null;
  if (!participant || !screen) return <p class="sim-empty">{t.se.noScreen}</p>;
  return <ScreenEditor key={`${participant.deviceId}:${screen.id}`} ctx={ctx} participant={participant} screen={screen} />;
}

type Tool = 'select' | 'rect' | 'free';
type View = { scale: number; x: number; y: number; fitted: boolean };

function ScreenEditor({ ctx, participant, screen }: { ctx: EditorContext; participant: Participant; screen: Screen }) {
  const { store } = ctx;
  const project = store.project.value;
  const scene = store.scene.value;
  const device = project.devices.find((d) => d.id === participant.deviceId)!;
  const pack = ctx.packFor(device.profile.systemId, device.type);
  const W = device.profile.width;
  // What falls under the camera's cutout of the real device assigned to it (2026-12-21).
  const under = device.cutout ? underHole(screen.elements, device.cutout, device.profile.width, device.profile.height) : [];
  const H = device.profile.height;
  const refs: Refs = { sceneId: scene.id, deviceId: participant.deviceId, screenId: screen.id };
  const selection = store.selection.value;
  const selectedId = selection?.kind === 'element' && selection.screenId === screen.id ? selection.elementId : null;
  const overImage = screen.mode === 'overImage';

  const [tool, setTool] = useState<Tool>('select');
  const [showZones, setShowZones] = useState(true);
  const [showSafe, setShowSafe] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0, fitted: true });
  const [guides, setGuides] = useState<Guides>({ x: [], y: [] });
  const [draft, setDraft] = useState<{ rect?: Frame; points?: Point[]; hover?: Point } | null>(null);
  const [asking, setAsking] = useState<{ type: ElementType; at: Point } | 'background' | 'palette' | null>(null);
  const [ghost, setGhost] = useState<{ type: ElementType; x: number; y: number } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Everything drawn, the hidden ones too: the editor shows what each element looks like.
  const shown = useMemo<Screen>(() => ({ ...screen, elements: screen.elements.map((e) => (e.visibleWhen ? (({ visibleWhen: _v, ...rest }) => rest as Element)(e) : e)) }), [screen]);
  const d = useMemo(() => drawContext(project, scene.id, participant.deviceId, shown, pack, ctx.files), [project, scene.id, participant.deviceId, shown, pack]);

  // ---------------------------------------------------------------- view
  const fitView = (): View | null => {
    const vp = viewport.current;
    if (!vp) return null;
    const pad = 24;
    const w = vp.clientWidth - pad * 2;
    const h = vp.clientHeight - pad * 2;
    if (w <= 0 || h <= 0) return null;
    // On a phone a tall screen fits the width, big enough for a finger; the finger pans down it (board M1).
    const byWidth = vp.clientWidth <= 600 && matchMedia('(pointer: coarse)').matches && w / W > h / H;
    const scale = Math.max(0.1, byWidth ? Math.min(w / W, 4) : Math.min(w / W, h / H, 4));
    return { scale, x: (vp.clientWidth - W * scale) / 2, y: byWidth ? pad : (vp.clientHeight - H * scale) / 2, fitted: true };
  };
  useLayoutEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const ro = new ResizeObserver(() => {
      if (!viewRef.current.fitted) return;
      const v = fitView();
      if (v) setView(v);
    });
    ro.observe(vp);
    return () => ro.disconnect();
  }, [W, H]);
  const zoomTo = (scale: number, around?: Point) => {
    const vp = viewport.current;
    if (!vp) return;
    const s = Math.min(8, Math.max(0.1, scale));
    const c = around ?? { x: vp.clientWidth / 2, y: vp.clientHeight / 2 };
    const v = viewRef.current;
    setView({ scale: s, x: c.x - ((c.x - v.x) / v.scale) * s, y: c.y - ((c.y - v.y) / v.scale) * s, fitted: false });
  };
  const fit = () => {
    const v = fitView();
    if (v) setView(v);
    return v;
  };
  // The zoom is said when the buttons change it, not each time the panel's size does (NVDA, 2026-12-23).
  const [zoomSaid, setZoomSaid] = useState('');
  const sayZoom = (scale: number) => setZoomSaid(`${Math.round(Math.min(8, Math.max(0.1, scale)) * 100)} %`);
  /** A point of the page in the profile's pixels. */
  const toProfile = (clientX: number, clientY: number): Point => {
    const r = viewport.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.x) / v.scale, y: (clientY - r.top - v.y) / v.scale };
  };

  // ---------------------------------------------------------------- edits
  const find = (id: string) => store.participant.peek()?.screens.find((s) => s.id === screen.id)?.elements.find((e) => e.id === id);
  const select = (elementId: string | null) => store.select(elementId ? { kind: 'element', screenId: screen.id, elementId } : { kind: 'screen', screenId: screen.id });
  const focusBox = (id: string) => requestAnimationFrame(() => overlay.current?.querySelector<HTMLElement>(`[data-box="${CSS.escape(id)}"]`)?.focus());

  const setFrame = (el: Element, frame: Frame, gesture: string, code: 'moveElement' | 'resizeElement', points?: Point[]) => {
    const fields: Record<string, unknown> = { frame };
    if (points) fields['points'] = points;
    store.apply(update(store.project.peek(), elementRef(refs, el.id), fields), gesture, label(code, el));
  };

  const addElement = (type: ElementType, at: Point, extra: { mediaId?: string; role?: PlacedRole } = {}) => {
    const el = newElement({ id: store.ids.next(), type, center: at, screen: { w: W, h: H }, ...extra, words: t.se.words });
    if (store.apply(create(store.project.peek(), screenRef(refs), 'element', el), undefined, label('addElement', el))) {
      select(el.id);
      focusBox(el.id);
    }
  };
  const startAdd = (type: ElementType, at: Point = { x: W / 2, y: H / 2 }) => {
    if (needsMedium(type) || type === 'system') setAsking({ type, at });
    else addElement(type, at);
  };

  const removeElement = (el: Element) => {
    if (store.apply(remove(store.project.peek(), elementRef(refs, el.id)), undefined, label('removeElement', el))) {
      select(null);
      requestAnimationFrame(() => overlay.current?.focus());
    }
  };
  const duplicateElement = (el: Element) => {
    const r = duplicate(store.project.peek(), elementRef(refs, el.id), store.ids);
    if (r.status !== 'ok') return void store.apply(r);
    const copyId = String(r.change.label.params['id']);
    const gesture = nextGesture('dup');
    store.apply(r, gesture, label('duplicateElement', el));
    store.apply(update(store.project.peek(), elementRef(refs, copyId), { frame: pastedFrame(el.frame, { w: W, h: H }) }), gesture, label('duplicateElement', el));
    select(copyId);
    focusBox(copyId);
  };
  const paste = () => {
    if (!clipboard || clipboard.deviceId !== participant.deviceId) return;
    const copy = renewIds(clipboard.element, store.ids);
    copy.frame = clipboard.screenId === screen.id ? pastedFrame(copy.frame, { w: W, h: H }) : { ...copy.frame };
    if (store.apply(create(store.project.peek(), screenRef(refs), 'element', copy), undefined, label('pasteElement', copy))) {
      select(copy.id);
      focusBox(copy.id);
    }
  };
  const layer = (el: Element, by: 1 | -1) => {
    const list = store.participant.peek()!.screens.find((s) => s.id === screen.id)!.elements;
    const to = layerTarget(list.findIndex((e) => e.id === el.id), by, list.length);
    if (to === null) return;
    store.apply(move(store.project.peek(), elementRef(refs, el.id), to), undefined, label('layerElement', el));
    focusBox(el.id);
  };
  const reorderTo = (el: Element, to: number) => {
    const list = store.participant.peek()!.screens.find((s) => s.id === screen.id)!.elements;
    if (list.findIndex((e) => e.id === el.id) === to) return;
    store.apply(move(store.project.peek(), elementRef(refs, el.id), to), undefined, label('layerElement', el));
  };

  // ---------------------------------------------------------------- keys
  // A burst of arrow presses is one step of the history.
  const keyGesture = useRef<{ id: string; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const arrowGesture = () => {
    const g = keyGesture.current ?? { id: nextGesture('keys'), timer: null };
    if (g.timer) clearTimeout(g.timer);
    g.timer = setTimeout(() => (keyGesture.current = null), 800);
    keyGesture.current = g;
    return g.id;
  };

  const onBoxKey = (e: KeyboardEvent, el: Element) => {
    const mod = e.ctrlKey || e.metaKey;
    const step = e.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const a = arrows[e.key];
    if (a && !mod) {
      e.preventDefault();
      const f = el.frame;
      if (e.altKey) {
        const w = Math.max(MIN_SIDE, f.w + a[0]);
        const h = Math.max(MIN_SIDE, f.h + a[1]);
        const points = el.type === 'touchZone' && el.points ? scalePoints(el.points, f, { w, h }) : undefined;
        setFrame(el, { ...f, w, h }, arrowGesture(), 'resizeElement', points);
      } else setFrame(el, { ...f, x: f.x + a[0], y: f.y + a[1] }, arrowGesture(), 'moveElement');
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeElement(el);
    } else if (matches(e, 'duplicateElement')) {
      e.preventDefault();
      duplicateElement(el);
    } else if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      clipboard = { deviceId: participant.deviceId, screenId: screen.id, element: el };
    } else if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      paste();
    } else if (matches(e, 'bringForward')) {
      e.preventDefault();
      layer(el, 1);
    } else if (matches(e, 'sendBackward')) {
      e.preventDefault();
      layer(el, -1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      select(null);
      overlay.current?.focus();
    }
  };

  const closeFree = () => {
    const pts = draft?.points;
    if (!pts || pts.length < 3) return;
    const zone = zoneFromPoints(pts);
    const el: Element = { id: store.ids.next(), type: 'touchZone', frame: zone.frame, points: zone.points, rules: [] };
    setDraft(null);
    setTool('select');
    if (store.apply(create(store.project.peek(), screenRef(refs), 'element', el), undefined, label('drawZone', el))) {
      select(el.id);
      focusBox(el.id);
    }
  };

  const onOverlayKey = (e: KeyboardEvent) => {
    if (e.target !== overlay.current) return;
    const mod = e.ctrlKey || e.metaKey;
    if (tool === 'free' && draft?.points) {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeFree();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setDraft({ ...draft, points: draft.points.slice(0, -1) });
      }
    }
    if (e.key === 'Escape' && tool !== 'select') {
      e.preventDefault();
      setTool('select');
      setDraft(null);
    } else if (mod && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      paste();
    }
  };

  // ---------------------------------------------------------------- pointer
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number; mid: Point } | null>(null);
  const drag = useRef<
    | { kind: 'move'; id: string; pointerId: number; start: Point; frame: Frame; moved: boolean; gesture: string; mouse: boolean }
    | { kind: 'resize'; id: string; pointerId: number; start: Point; frame: Frame; handle: Handle; points?: Point[]; gesture: string }
    | { kind: 'pan'; pointerId: number; start: Point; view: View; moved: boolean }
    | { kind: 'rect'; pointerId: number; start: Point }
    | null
  >(null);

  const local = (e: PointerEvent): Point => {
    const r = viewport.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointers.current.set(e.pointerId, local(e));
    viewport.current!.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      // Two fingers: zoom around their middle; whatever one finger began stops.
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: viewRef.current.scale, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      drag.current = null;
      setGuides({ x: [], y: [] });
      return;
    }
    const target = e.target as HTMLElement;
    const p = toProfile(e.clientX, e.clientY);
    if (tool === 'rect') {
      drag.current = { kind: 'rect', pointerId: e.pointerId, start: p };
      setDraft({ rect: { x: p.x, y: p.y, w: 0, h: 0 } });
      return;
    }
    if (tool === 'free') {
      const pts = draft?.points ?? [];
      if (nearFirst(pts, p, 12 / viewRef.current.scale)) closeFree();
      else setDraft({ points: [...pts, p], hover: p });
      return;
    }
    const handle = target.closest<HTMLElement>('[data-handle]');
    let box = target.closest<HTMLElement>('[data-box]');
    if (handle && selectedId) {
      // The handles' grab areas reach inside the element: there only the drawn square resizes,
      // and on an element too small on screen to hold its squares, nothing does: its corners are drawn outside.
      const sq = handle.getBoundingClientRect();
      const onSquare = e.clientX >= sq.left && e.clientX <= sq.right && e.clientY >= sq.top && e.clientY <= sq.bottom;
      const own = overlay.current?.querySelector<HTMLElement>(`[data-box="${selectedId}"]`) ?? null;
      const r = own?.getBoundingClientRect();
      const inside = !!r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
      const small = !!r && (r.width < SMALL_BOX || r.height < SMALL_BOX);
      if (inside && (small || !onSquare)) box = own;
    }
    if (handle && selectedId && box === null) {
      const el = find(selectedId);
      if (!el) return;
      e.preventDefault();
      // The keyboard keeps working on the element after a resize.
      if (e.pointerType === 'mouse') overlay.current?.querySelector<HTMLElement>(`[data-box="${el.id}"]`)?.focus({ preventScroll: true });
      drag.current = { kind: 'resize', id: el.id, pointerId: e.pointerId, start: p, frame: el.frame, handle: handle.dataset['handle'] as Handle, ...(el.type === 'touchZone' && el.points ? { points: el.points } : {}), gesture: nextGesture('resize') };
      return;
    }
    if (box) {
      const el = find(box.dataset['box']!);
      if (!el) return;
      e.preventDefault();
      const mouse = e.pointerType === 'mouse';
      // With the mouse, pressing selects; a finger selects on lifting without having moved, so a drag does not open the sheet.
      if (mouse && selectedId !== el.id) select(el.id);
      if (mouse) box.focus({ preventScroll: true });
      drag.current = { kind: 'move', id: el.id, pointerId: e.pointerId, start: p, frame: el.frame, moved: false, gesture: nextGesture('move'), mouse };
      return;
    }
    drag.current = { kind: 'pan', pointerId: e.pointerId, start: local(e), view: viewRef.current, moved: false };
  };

  const onPointerMove = (e: PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, local(e));
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current.dist > 0) zoomTo(pinch.current.scale * (dist / pinch.current.dist), pinch.current.mid);
      return;
    }
    if (tool === 'free' && draft?.points) setDraft({ ...draft, hover: toProfile(e.clientX, e.clientY) });
    const g = drag.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const p = toProfile(e.clientX, e.clientY);
    const scale = viewRef.current.scale;
    switch (g.kind) {
      case 'rect': {
        const x = Math.min(g.start.x, p.x);
        const y = Math.min(g.start.y, p.y);
        setDraft({ rect: { x, y, w: Math.abs(p.x - g.start.x), h: Math.abs(p.y - g.start.y) } });
        return;
      }
      case 'pan': {
        const l = local(e);
        const dx = l.x - g.start.x;
        const dy = l.y - g.start.y;
        if (!g.moved && Math.hypot(dx, dy) < DRAG_START) return;
        g.moved = true;
        setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy, fitted: false });
        return;
      }
      case 'move': {
        const dx = p.x - g.start.x;
        const dy = p.y - g.start.y;
        if (!g.moved && Math.hypot(dx, dy) * scale < DRAG_START) return;
        g.moved = true;
        const el = find(g.id);
        if (!el) return;
        const others = (store.participant.peek()?.screens.find((s) => s.id === screen.id)?.elements ?? []).filter((x) => x.id !== g.id).map((x) => x.frame);
        const moved = { ...g.frame, x: g.frame.x + dx, y: g.frame.y + dy };
        const snapped = e.altKey ? { frame: { ...moved, x: Math.round(moved.x), y: Math.round(moved.y) }, guides: { x: [], y: [] } } : snapMove(moved, others, { w: W, h: H }, SNAP / scale);
        setGuides(snapped.guides);
        if (snapped.frame.x !== el.frame.x || snapped.frame.y !== el.frame.y) setFrame(el, snapped.frame, g.gesture, 'moveElement');
        return;
      }
      case 'resize': {
        const el = find(g.id);
        if (!el) return;
        const frame = resizeFrame(g.frame, g.handle, p.x - g.start.x, p.y - g.start.y, e.shiftKey);
        if (frame.x === el.frame.x && frame.y === el.frame.y && frame.w === el.frame.w && frame.h === el.frame.h) return;
        setFrame(el, frame, g.gesture, 'resizeElement', g.points ? scalePoints(g.points, g.frame, frame) : undefined);
        return;
      }
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const g = drag.current;
    if (!g || g.pointerId !== e.pointerId) return;
    drag.current = null;
    setGuides({ x: [], y: [] });
    if (g.kind === 'rect') {
      const r = draft?.rect;
      setDraft(null);
      if (!r || r.w < MIN_SIDE || r.h < MIN_SIDE) return;
      const el: Element = { id: store.ids.next(), type: 'touchZone', frame: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, rules: [] };
      setTool('select');
      if (store.apply(create(store.project.peek(), screenRef(refs), 'element', el), undefined, label('drawZone', el))) {
        select(el.id);
        focusBox(el.id);
      }
      return;
    }
    if (g.kind === 'move' && !g.moved && !g.mouse) select(g.id);
    if (g.kind === 'pan' && !g.moved) {
      select(null);
      overlay.current?.focus({ preventScroll: true });
    }
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = viewport.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomTo(viewRef.current.scale * Math.exp(-e.deltaY / 400), { x: e.clientX - r.left, y: e.clientY - r.top });
    else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY, fitted: false }));
  };
  useEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    // Not passive: Ctrl+wheel zooms the screen, not the page.
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  });

  // ---------------------------------------------------------------- palette drag
  const paletteDrag = useRef<{ type: ElementType; pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const onPaletteDown = (e: PointerEvent, type: ElementType) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    paletteDrag.current = { type, pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPaletteMove = (e: PointerEvent) => {
    const g = paletteDrag.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < DRAG_START * 2) return;
    g.moved = true;
    setGhost({ type: g.type, x: e.clientX, y: e.clientY });
  };
  const onPaletteUp = (e: PointerEvent) => {
    const g = paletteDrag.current;
    paletteDrag.current = null;
    setGhost(null);
    if (!g || g.pointerId !== e.pointerId || !g.moved) return;
    const r = viewport.current?.getBoundingClientRect();
    if (!r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    startAdd(g.type, toProfile(e.clientX, e.clientY));
  };
  // A drag from the palette ends in a click on the button: that click must not add a second element.
  const swallowClick = useRef(false);

  // ---------------------------------------------------------------- pickers
  const media = project.media;
  const paletteUnavailable = (type: ElementType): string | undefined => {
    const kind = needsMedium(type);
    if (kind && !media.some((m) => m.kind === kind)) return kind === 'image' ? t.se.noImages : t.se.noVideos;
    return undefined;
  };
  const askItems = (): PickerItem[] => {
    if (asking === 'background') return media.filter((m) => m.kind === 'image').map((m) => ({ id: m.id, label: m.name }));
    if (asking === 'palette') {
      return PALETTE.map((type) => {
        const why = paletteUnavailable(type);
        return why ? { id: type, label: t.se.types[type], unavailable: why } : { id: type, label: t.se.types[type] };
      });
    }
    if (!asking) return [];
    if (asking.type === 'system') {
      return PLACED_ROLES.map((r) => {
        const ok = pack !== null && componentFor(pack, r, device.type) !== null;
        return ok ? { id: r, label: t.se.roles[r] } : { id: r, label: t.se.roles[r], unavailable: t.se.roleMissing };
      });
    }
    const kind = needsMedium(asking.type);
    return media.filter((m) => m.kind === kind).map((m) => ({ id: m.id, label: m.name }));
  };
  const onAsked = (id: string) => {
    const a = asking;
    setAsking(null);
    if (a === 'background') {
      store.apply(update(store.project.peek(), screenRef(refs), { backgroundMediaId: id }), undefined, { code: 'background', params: { kind: 'screen', name: screen.name } });
      return;
    }
    if (a === 'palette') return startAdd(id as ElementType);
    if (!a) return;
    if (a.type === 'system') addElement('system', a.at, { role: id as PlacedRole });
    else addElement(a.type, a.at, { mediaId: id });
  };

  const setMode = (mode: Screen['mode']) => {
    if (mode === screen.mode) return;
    store.apply(update(store.project.peek(), screenRef(refs), { mode }), undefined, { code: 'screenMode', params: { kind: 'screen', name: screen.name } });
    setTool('select');
    setDraft(null);
    if (mode === 'overImage' && !screen.backgroundMediaId && media.some((m) => m.kind === 'image')) setAsking('background');
  };

  // ---------------------------------------------------------------- drawing
  const s = view.scale;
  const px = (f: Frame) => ({ left: `${view.x + f.x * s}px`, top: `${view.y + f.y * s}px`, width: `${f.w * s}px`, height: `${f.h * s}px` });
  const selected = selectedId ? screen.elements.find((e) => e.id === selectedId) : undefined;
  const background = screen.backgroundMediaId ? media.find((m) => m.id === screen.backgroundMediaId) : undefined;
  const zones = screen.elements.filter((e): e is Extract<Element, { type: 'touchZone' }> => e.type === 'touchZone');
  const layersTopFirst = [...screen.elements].reverse();
  const onlyZones = overImage && screen.elements.length > 0 && screen.elements.every((e) => e.type === 'touchZone');

  return (
    <div class="sim-screen-panel">
     <div class="sim-screen-body" data-layers-open={layersOpen || undefined}>
      <aside class="sim-screen-side" aria-label={t.se.sideLabel}>
        <section class="sim-screen-list" aria-label={t.se.screens}>
          <h3>
            {t.se.screens}
            <button type="button" class="sim-icon-button" aria-label={t.addScreen} title={t.addScreen} onClick={() => addScreen(store)}>
              +
            </button>
          </h3>
          <label class="sim-screen-select">
            <span class="sim-visually-hidden">{t.se.screens}</span>
            <select value={screen.id} onChange={(e) => store.select({ kind: 'screen', screenId: (e.target as HTMLSelectElement).value })}>
              {participant.screens.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <ul>
            {participant.screens.map((x) => (
              <li key={x.id}>
                <button type="button" aria-current={x.id === screen.id ? 'true' : undefined} onClick={() => store.select({ kind: 'screen', screenId: x.id })}>
                  {x.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <button type="button" class="sim-button sim-layers-toggle" aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}>
          {onlyZones ? t.se.zones : t.se.layers} ({screen.elements.length})
        </button>
        <Layers
          heading={onlyZones ? t.se.zones : t.se.layers}
          items={layersTopFirst}
          count={screen.elements.length}
          selectedId={selectedId}
          onSelect={(id) => {
            select(id);
            focusBox(id);
          }}
          onLayer={layer}
          onReorder={reorderTo}
        />
      </aside>
      <section class="sim-screen-main" aria-label={`${t.panels.screen}: ${screen.name}`}>
        <div class="sim-screen-toolbar" role="toolbar" aria-label={t.se.toolbar}>
          <div class="sim-segmented" role="group" aria-label={t.se.mode}>
            <button type="button" aria-pressed={!overImage} onClick={() => setMode('build')}>
              {t.se.build}
            </button>
            <button type="button" aria-pressed={overImage} onClick={() => setMode('overImage')}>
              {t.se.overImage}
            </button>
          </div>
          {overImage ? (
            <div class="sim-palette" role="group" aria-label={t.se.zoneTools}>
              <button type="button" class="sim-button" onClick={() => setAsking('background')} disabled={!media.some((m) => m.kind === 'image')} title={media.some((m) => m.kind === 'image') ? undefined : t.se.noImages}>
                {background ? t.se.changeImage : t.se.pickImage}
              </button>
              <button type="button" class="sim-button" aria-pressed={tool === 'rect'} onClick={() => (setTool(tool === 'rect' ? 'select' : 'rect'), setDraft(null), overlay.current?.focus())}>
                {t.se.rectZone}
              </button>
              <button type="button" class="sim-button" aria-pressed={tool === 'free'} onClick={() => (setTool(tool === 'free' ? 'select' : 'free'), setDraft(null), overlay.current?.focus())}>
                {t.se.freeZone}
              </button>
            </div>
          ) : (
            <button type="button" class="sim-button sim-palette-add" aria-haspopup="dialog" onClick={() => setAsking('palette')}>
              {t.se.addFromPalette}
            </button>
          )}
          {!overImage && (
            <div class="sim-palette" data-elements role="group" aria-label={t.se.palette}>
              {PALETTE.map((type) => {
                const why = paletteUnavailable(type);
                return (
                  <button
                    key={type}
                    type="button"
                    class="sim-button"
                    data-palette={type}
                    aria-disabled={why ? 'true' : undefined}
                    title={why ?? t.se.paletteHint}
                    onPointerDown={(e) => !why && onPaletteDown(e, type)}
                    onPointerMove={onPaletteMove}
                    onPointerUp={(e) => {
                      if (paletteDrag.current?.moved) swallowClick.current = true;
                      onPaletteUp(e);
                    }}
                    onPointerCancel={() => ((paletteDrag.current = null), setGhost(null))}
                    onClick={() => {
                      if (swallowClick.current) return void (swallowClick.current = false);
                      if (!why) startAdd(type);
                    }}
                  >
                    {t.se.types[type]}
                  </button>
                );
              })}
            </div>
          )}
          <label class="sim-check sim-zones-toggle">
            <input type="checkbox" checked={showZones} onChange={(e) => setShowZones((e.target as HTMLInputElement).checked)} />
            {t.se.showZones}
          </label>
          <label class="sim-check sim-zones-toggle" title={t.sc.safeAreaHint}>
            <input type="checkbox" checked={showSafe} onChange={(e) => setShowSafe((e.target as HTMLInputElement).checked)} />
            {t.sc.showSafeArea}
          </label>
          <div class="sim-zoom" role="group" aria-label={t.se.zoom}>
            <button type="button" class="sim-icon-button" aria-label={t.zoomOut} onClick={() => (zoomTo(view.scale / 1.25), sayZoom(view.scale / 1.25))}>
              −
            </button>
            <output class="sim-mono" aria-live="off">
              {Math.round(view.scale * 100)} %
            </output>
            <span class="sim-visually-hidden" role="status">
              {zoomSaid}
            </span>
            <button type="button" class="sim-icon-button" aria-label={t.zoomIn} onClick={() => (zoomTo(view.scale * 1.25), sayZoom(view.scale * 1.25))}>
              +
            </button>
            <button
              type="button"
              class="sim-button"
              aria-pressed={view.fitted}
              onClick={() => {
                const v = fit();
                if (v) sayZoom(v.scale);
              }}
            >
              {t.se.fit}
            </button>
          </div>
          {background && (
            <span class="sim-mono sim-hint sim-screen-image">
              {background.name}
              {background.width && background.height ? ` · ${background.width} × ${background.height}` : ''}
            </span>
          )}
        </div>
        {under.length > 0 && (
          <p class="sim-warn" role="status" data-under-cutout>
            {t.sc.cutout.under(under.length, device.name)} {under.map((e) => e.name ?? t.se.types[e.type]).join(', ')}
          </p>
        )}
        <div
          ref={viewport}
          class="sim-screen-viewport"
          data-tool={tool}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDblClick={() => tool === 'free' && closeFree()}
        >
          {/* Over the canvas, not above it: showing it must not refit the screen while drawing. */}
          {tool !== 'select' && (
            <p class="sim-screen-tip" role="status">
              {tool === 'rect' ? t.se.rectTip : t.se.freeTip}
            </p>
          )}
          <div class="sim-screen-device" style={{ left: `${view.x}px`, top: `${view.y}px`, width: `${W}px`, height: `${H}px`, transform: `scale(${s})`, background: screen.kind === 'overlay' ? 'transparent' : packRole(pack, 'color.background', '#000') }} inert>
            {d && <ScreenView screen={shown} d={d} />}
            {showSafe && <SafeAreas area={device.profile.safeArea} />}
            {device.cutout && <CutoutMarks hole={device.cutout} />}
          </div>
          <div ref={overlay} class="sim-screen-overlay" tabIndex={-1} aria-label={t.se.canvas(screen.name)} onKeyDown={onOverlayKey}>
            {showZones && zones.length > 0 && (
              <svg class="sim-zones" aria-hidden="true">
                {zones.map((z) => {
                  const pts = (z.points ?? [{ x: 0, y: 0 }, { x: z.frame.w, y: 0 }, { x: z.frame.w, y: z.frame.h }, { x: 0, y: z.frame.h }]).map((p) => `${view.x + (z.frame.x + p.x) * s},${view.y + (z.frame.y + p.y) * s}`).join(' ');
                  return <polygon key={z.id} points={pts} data-selected={z.id === selectedId || undefined} />;
                })}
              </svg>
            )}
            {screen.elements.map((el) => (
              <button
                key={el.id}
                type="button"
                class="sim-box"
                data-box={el.id}
                data-type={el.type}
                data-selected={el.id === selectedId || undefined}
                data-conditional={el.visibleWhen ? true : undefined}
                aria-label={layerLabel(el)}
                aria-pressed={el.id === selectedId}
                style={px(el.frame)}
                onFocus={(e) => (e.currentTarget as HTMLElement).matches(':focus-visible') && selectedId !== el.id && select(el.id)}
                onKeyDown={(e) => onBoxKey(e, el)}
              >
                {showZones && el.type === 'touchZone' && <span class="sim-zone-label">{layerLabel(el)}</span>}
              </button>
            ))}
            {selected && tool === 'select' && (
              <div class="sim-selection" style={px(selected.frame)} data-small={selected.frame.w * s < SMALL_BOX || selected.frame.h * s < SMALL_BOX || undefined} aria-hidden="true">
                {HANDLES.map((h) => (
                  <span key={h} class="sim-handle" data-handle={h} />
                ))}
                <span class="sim-size sim-mono">
                  {selected.frame.w} × {selected.frame.h}
                </span>
              </div>
            )}
            {guides.x.map((x) => (
              <div key={`x${x}`} class="sim-guide sim-guide-v" style={{ left: `${view.x + x * s}px`, top: `${view.y}px`, height: `${H * s}px` }} aria-hidden="true" />
            ))}
            {guides.y.map((y) => (
              <div key={`y${y}`} class="sim-guide sim-guide-h" style={{ top: `${view.y + y * s}px`, left: `${view.x}px`, width: `${W * s}px` }} aria-hidden="true" />
            ))}
            {draft?.rect && <div class="sim-draft" style={px(draft.rect)} aria-hidden="true" />}
            {draft?.points && (
              <svg class="sim-zones sim-draft-poly" aria-hidden="true">
                <polyline points={[...draft.points, ...(draft.hover ? [draft.hover] : [])].map((p) => `${view.x + p.x * s},${view.y + p.y * s}`).join(' ')} />
                {draft.points.map((p, i) => (
                  <circle key={i} cx={view.x + p.x * s} cy={view.y + p.y * s} r={i === 0 ? 6 : 4} />
                ))}
              </svg>
            )}
          </div>
        </div>
      </section>
      {ghost && (
        <div class="sim-palette-ghost" style={{ left: `${ghost.x}px`, top: `${ghost.y}px` }} aria-hidden="true">
          {t.se.types[ghost.type]}
        </div>
      )}
      {asking && (
        <Picker
          title={asking === 'palette' ? t.se.palette : asking === 'background' ? t.se.pickImage : asking.type === 'system' ? t.se.pickRole : asking.type === 'image' ? t.se.pickImage : t.se.pickVideo}
          items={askItems()}
          onPick={onAsked}
          onClose={() => setAsking(null)}
        />
      )}
     </div>
    </div>
  );
}

/**
 * The layers, top first, as board G lists them. Each row selects its
 * element; Alt+arrows or dragging the grip moves it up or down.
 */
function Layers({
  heading,
  items,
  count,
  selectedId,
  onSelect,
  onLayer,
  onReorder,
}: {
  heading: string;
  items: Element[];
  count: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onLayer: (el: Element, by: 1 | -1) => void;
  onReorder: (el: Element, to: number) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<{ id: string; pointerId: number; over: number } | null>(null);
  const rowAt = (clientY: number): number => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(':scope > li') ?? [])];
    let i = rows.findIndex((r) => clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
    if (i < 0) i = rows.length - 1;
    return i;
  };
  return (
    <section class="sim-layers" aria-label={heading}>
      <h3>{heading}</h3>
      {items.length === 0 ? (
        <p class="sim-hint">{t.se.noLayers}</p>
      ) : (
        <ol ref={list} title={items.length > 1 ? t.se.layersHint : undefined}>
          {items.map((el, row) => (
            <li key={el.id} data-drop={dragging && dragging.over === row && dragging.id !== el.id ? 'here' : undefined}>
              <span
                class="sim-rule-drag"
                aria-hidden="true"
                title={t.se.dragLayer}
                onPointerDown={(e) => {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setDragging({ id: el.id, pointerId: e.pointerId, over: row });
                }}
                onPointerMove={(e) => dragging && dragging.pointerId === e.pointerId && setDragging({ ...dragging, over: rowAt(e.clientY) })}
                onPointerUp={(e) => {
                  if (!dragging || dragging.pointerId !== e.pointerId) return;
                  // Rows are top first; the list keeps the bottom first.
                  onReorder(el, count - 1 - dragging.over);
                  setDragging(null);
                }}
                onPointerCancel={() => setDragging(null)}
              >
                ⋮⋮
              </span>
              <button
                type="button"
                aria-current={el.id === selectedId ? 'true' : undefined}
                aria-describedby="sim-layers-hint"
                data-layer={el.id}
                onClick={() => onSelect(el.id)}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                  e.preventDefault();
                  onLayer(el, e.key === 'ArrowUp' ? 1 : -1);
                  requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(el.id)}"]`)?.focus());
                }}
              >
                {layerLabel(el)}
                {el.visibleWhen && <span class="sim-hint"> · {t.se.conditional}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}
      {items.length > 1 && (
        <p id="sim-layers-hint" class="sim-visually-hidden">
          {t.se.layersHint}
        </p>
      )}
    </section>
  );
}

/** The profile's safe areas over the screen, in its coordinates (board AY). */
function SafeAreas({ area }: { area: { top: number; right: number; bottom: number; left: number } }) {
  return (
    <div data-safe-areas aria-hidden="true">
      {area.top > 0 && <div class="sim-safe-area" style={{ left: 0, right: 0, top: 0, height: `${area.top}px`, borderBottomWidth: '1px' }} />}
      {area.bottom > 0 && <div class="sim-safe-area" style={{ left: 0, right: 0, bottom: 0, height: `${area.bottom}px`, borderTopWidth: '1px' }} />}
      {area.left > 0 && <div class="sim-safe-area" style={{ left: 0, top: 0, bottom: 0, width: `${area.left}px`, borderRightWidth: '1px' }} />}
      {area.right > 0 && <div class="sim-safe-area" style={{ right: 0, top: 0, bottom: 0, width: `${area.right}px`, borderLeftWidth: '1px' }} />}
    </div>
  );
}
