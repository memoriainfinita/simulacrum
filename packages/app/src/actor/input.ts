// SPDX-License-Identifier: GPL-3.0-or-later
// From the browser's pointer, wheel and keyboard events to the engine's
// inputs. Touch devices get touch gestures from any pointer; a PC gets mouse
// clicks, the wheel and hover from the mouse, and touch gestures from touch
// only if it has a touchscreen. Also: the Back trap, the emulated keyboard and
// the hidden gesture that opens the actor's menu.
//
// In the editor's previews (design of 2026-12-23) it runs in preview mode: the
// device's place comes from its element on the page, keys come only while the
// preview has the focus and never reach the editor's shortcuts (Tab and F6
// still move the focus away), and there is no Back trap and no hidden gesture.
import { signal } from '@preact/signals';
import type { InputBody, PointerTarget } from '@simulacrum/core';
import { TouchGestures, THRESHOLDS, type Gesture } from './gestures.ts';
import type { ActorHost } from './host.ts';
import { stageFit } from './geometry.ts';
import { insets } from './cutout.ts';

/** At most one pointerMove per this many milliseconds. */
const MOVE_EVERY_MS = 16;

type Hit =
  | { kind: 'element'; elementId: string; node: HTMLElement }
  | { kind: 'notification' }
  | { kind: 'key'; id: string; value: string | null }
  | { kind: 'screen' }
  | { kind: 'outside' };

/** The editor's preview: where it may take input, and nothing of the actor's own page. */
export interface PreviewMode {
  /** False while it must not take input (00:00 before Start, an attempt playing back, a real device's replica). */
  enabled: () => boolean;
}

const timers = { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (id: unknown) => clearTimeout(id as number) };

/** Key of the emulated keyboard as the key the engine receives. */
export function keyValue(value: string): string {
  return value === '\b' ? 'Backspace' : value === '\n' ? 'Enter' : value;
}

export class InputController {
  readonly pressed = signal<string | null>(null);
  readonly pressedKey = signal<string | null>(null);
  readonly notificationPressed = signal(false);
  readonly menuOpen = signal(false);

  private readonly touch: TouchGestures;
  private downHit: Hit = { kind: 'outside' };
  private downDevice = { x: 0, y: 0 };
  private downClient = { x: 0, y: 0 };
  private scrollBase = 0;
  private scrollMax = 0;
  private mouse: { x: number; y: number; ms: number; moved: boolean; hit: Hit } | null = null;
  private lastClick: { x: number; y: number; ms: number } | null = null;
  private lastMoveMs = -Infinity;
  private hover: string | null = null;
  private cornerTimer: ReturnType<typeof setTimeout> | null = null;
  /** The touch started in the hidden-gesture corner: holding it is for the menu, not for the flow. */
  private cornerDown = false;
  private readonly held = new Set<string>();
  private keysTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly host: ActorHost,
    private readonly root: HTMLElement,
    private readonly preview: PreviewMode | null = null,
  ) {
    this.touch = new TouchGestures((g) => this.gesture(g), timers);
    this.bind();
  }

  dispose(): void {
    for (const f of this.off.splice(0)) f();
    this.touch.cancel();
    this.cancelCorner();
    if (this.keysTimer) clearTimeout(this.keysTimer);
  }

  private send(body: InputBody): void {
    if (this.menuOpen.value || !this.enabled()) return;
    this.host.input(body);
  }

  private enabled(): boolean {
    return this.preview === null || this.preview.enabled();
  }

  /** The system's Back, from the preview's own button: a preview has no Back of the browser's. */
  back(): void {
    this.send({ type: 'back' });
  }

  // ------------------------------------------------------------ geometry

  /** Real screen point (CSS px) to device coordinates. */
  toDevice(clientX: number, clientY: number): { x: number; y: number } {
    const f = this.fit();
    return { x: Math.round((clientX - f.x) / f.scale), y: Math.round((clientY - f.y) / f.scale) };
  }

  private scale(): number {
    return this.fit().scale;
  }

  /** The stage's own fit (actor/stage.tsx), inside the safe areas when the device asks for it. */
  private fit(): { scale: number; x: number; y: number } {
    if (this.preview) {
      const el = this.root.querySelector<HTMLElement>('[data-device]');
      return el ? rectFit(el.getBoundingClientRect(), this.host.ctx.device.profile.width) : { scale: 1, x: 0, y: 0 };
    }
    const { width, height, fitSafeArea } = this.host.ctx.device.profile;
    return stageFit(width, height, innerWidth, innerHeight, insets.peek(), fitSafeArea === true);
  }

  hitAt(clientX: number, clientY: number): Hit {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!el || !this.root.contains(el)) return { kind: 'outside' };
    if (el.closest('[data-target="notification"]')) return { kind: 'notification' };
    const key = el.closest<HTMLElement>('[data-key]');
    if (key) return { kind: 'key', id: key.dataset['key']!, value: key.dataset['value'] ?? null };
    const node = el.closest<HTMLElement>('[data-element]');
    if (node) return { kind: 'element', elementId: node.dataset['element']!, node };
    if (el.closest('[data-device]')) return { kind: 'screen' };
    return { kind: 'outside' };
  }

  private target(hit: Hit): PointerTarget | null {
    if (hit.kind === 'element') return { kind: 'element', elementId: hit.elementId };
    if (hit.kind === 'notification') return { kind: 'notification' };
    if (hit.kind === 'screen') return { kind: 'screen' };
    return null;
  }

  private inCorner(p: { x: number; y: number }): boolean {
    if (this.preview) return false;
    const { width, height } = this.host.ctx.device.profile;
    const c = this.host.ctx.device.simulation.hiddenGesture.corner;
    const left = c === 'topLeft' || c === 'bottomLeft';
    const top = c === 'topLeft' || c === 'topRight';
    const size = this.host.ctx.device.simulation.hiddenGesture.sizePx;
    return (left ? p.x <= size : p.x >= width - size) && (top ? p.y <= size : p.y >= height - size);
  }

  private touchMode(pointerType: string): boolean {
    const d = this.host.ctx.device;
    if (d.type !== 'pc') return true;
    return pointerType === 'touch' && d.touchscreen;
  }

  // ------------------------------------------------------------ binding

  private on<K extends keyof WindowEventMap>(target: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, fn as EventListener, options);
    this.off.push(() => target.removeEventListener(type, fn as EventListener, options));
  }

  private bind(): void {
    const r = this.root;
    this.on(r, 'pointerdown', (e) => this.pointerDown(e));
    this.on(r, 'pointermove', (e) => this.pointerMove(e));
    this.on(r, 'pointerup', (e) => this.pointerUp(e));
    this.on(r, 'pointercancel', () => this.pointerCancel());
    this.on(r, 'contextmenu', (e) => this.contextMenu(e));
    this.on(r, 'wheel', (e) => this.wheel(e), { passive: false });
    if (this.preview) {
      this.on(r, 'keydown', (e) => this.previewKeyDown(e));
      this.on(r, 'keyup', (e) => this.keyUp(e));
      this.on(r, 'blur', () => this.held.clear());
      return;
    }
    this.on(window, 'keydown', (e) => this.keyDown(e));
    this.on(window, 'keyup', (e) => this.keyUp(e));
    this.on(window, 'blur', () => this.held.clear());
    this.trapBack();
  }

  /** A key on the focused preview: the flow's, not the editor's; Tab and F6 leave it, so the keyboard is never caught. */
  private previewKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Tab' || e.key === 'F6') return;
    if (!this.enabled()) return;
    e.stopPropagation();
    this.keyDown(e);
  }

  /**
   * Back goes to the flow, not out of the page (design of 2026-12-22). Two
   * traps, both armed again only by a touch or a key: browsers let a page keep
   * one Back per user activation, and skip a trap set up without one (a history
   * entry pushed inside popstate, a CloseWatcher created in its own onclose).
   * CloseWatcher, where it exists, gets the first Back; the history entry the
   * next. With no touch in between, the Back after that leaves the page: the
   * device then comes back to the scene on reopening (net/rejoin.ts).
   */
  private trapBack(): void {
    type Watcher = { onclose: (() => void) | null; destroy(): void };
    // Only where the system has a Back: on a PC, Esc also closes a watcher, and Esc is a key of the flow there.
    const type = this.host.ctx.device.type;
    const W = type === 'phone' || type === 'tablet' ? (globalThis as { CloseWatcher?: new () => Watcher }).CloseWatcher : undefined;
    let watcher: Watcher | null = null;
    let entry = false;
    const arm = () => {
      if (W && !watcher) {
        try {
          const w = new W();
          w.onclose = () => {
            if (watcher === w) watcher = null;
            this.send({ type: 'back' });
          };
          watcher = w;
        } catch {
          watcher = null;
        }
      }
      if (!entry) {
        entry = true;
        history.pushState({ simulacrum: true }, '');
      }
    };
    this.on(window, 'pointerup', arm, { capture: true });
    this.on(window, 'keydown', arm, { capture: true });
    this.on(window, 'popstate', () => {
      entry = false;
      this.send({ type: 'back' });
    });
    this.off.push(() => {
      if (watcher) {
        watcher.onclose = null;
        watcher.destroy();
        watcher = null;
      }
    });
  }

  // ------------------------------------------------------------ pointer

  private pointerDown(e: PointerEvent): void {
    if (this.menuOpen.value) return;
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (this.preview) {
      // Pressing a preview gives it the keyboard; preventDefault below would not.
      this.root.focus({ preventScroll: true });
      if (!this.enabled()) return;
    }
    e.preventDefault();
    this.root.setPointerCapture?.(e.pointerId);
    const hit = this.hitAt(e.clientX, e.clientY);
    const p = this.toDevice(e.clientX, e.clientY);
    this.downHit = hit;
    this.downDevice = p;
    this.downClient = { x: e.clientX, y: e.clientY };
    this.press(hit, true);
    this.prepareScroll(hit);
    this.cornerDown = this.inCorner(p);
    if (this.cornerDown) this.startCorner();
    if (this.touchMode(e.pointerType)) this.touch.down(e.clientX, e.clientY, e.timeStamp);
    else this.mouse = { x: e.clientX, y: e.clientY, ms: e.timeStamp, moved: false, hit };
  }

  private pointerMove(e: PointerEvent): void {
    if (!e.isPrimary) return;
    if (this.touch.active) {
      if (Math.hypot(e.clientX - this.downClient.x, e.clientY - this.downClient.y) >= THRESHOLDS.swipePx) {
        this.cancelCorner();
        this.press(this.downHit, false);
      }
      this.touch.move(e.clientX, e.clientY, e.timeStamp);
      return;
    }
    if (this.mouse) {
      const dx = e.clientX - this.mouse.x;
      const dy = e.clientY - this.mouse.y;
      if (!this.mouse.moved && Math.hypot(dx, dy) >= THRESHOLDS.swipePx) {
        this.mouse.moved = true;
        this.press(this.mouse.hit, false);
        this.cancelCorner();
      }
      if (this.mouse.moved) this.drag(dx, dy);
    }
    if (this.host.ctx.device.type === 'pc' && e.pointerType === 'mouse') this.mouseMove(e);
  }

  private pointerUp(e: PointerEvent): void {
    if (!e.isPrimary) return;
    this.cancelCorner();
    this.press(this.downHit, false);
    if (this.touch.active) {
      this.touch.up(e.clientX, e.clientY, e.timeStamp);
      return;
    }
    const m = this.mouse;
    this.mouse = null;
    if (!m || m.moved) return;
    const target = this.target(m.hit);
    if (m.hit.kind === 'key') return this.typeKey(m.hit);
    if (!target) return;
    const last = this.lastClick;
    const double = last && e.timeStamp - last.ms <= THRESHOLDS.doubleTapMs && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= THRESHOLDS.doubleTapSlopPx;
    this.lastClick = double ? null : { x: e.clientX, y: e.clientY, ms: e.timeStamp };
    const p = this.downDevice;
    this.send({ type: 'pointer', gesture: double ? 'doubleClick' : 'click', target, x: p.x, y: p.y });
  }

  private pointerCancel(): void {
    this.touch.cancel();
    this.mouse = null;
    this.cancelCorner();
    this.press(this.downHit, false);
  }

  private contextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (this.host.ctx.device.type !== 'pc') return;
    const target = this.target(this.hitAt(e.clientX, e.clientY));
    const p = this.toDevice(e.clientX, e.clientY);
    if (target) this.send({ type: 'pointer', gesture: 'rightClick', target, x: p.x, y: p.y });
  }

  private mouseMove(e: PointerEvent): void {
    const p = this.toDevice(e.clientX, e.clientY);
    const hit = this.hitAt(e.clientX, e.clientY);
    const now = e.timeStamp;
    const over = hit.kind === 'element' ? hit.elementId : null;
    if (over !== this.hover) {
      if (this.hover !== null) this.send({ type: 'pointer', gesture: 'hoverLeave', target: { kind: 'element', elementId: this.hover }, x: p.x, y: p.y });
      if (over !== null) this.send({ type: 'pointer', gesture: 'hoverEnter', target: { kind: 'element', elementId: over }, x: p.x, y: p.y });
      this.hover = over;
      this.lastMoveMs = now;
      return;
    }
    if (now - this.lastMoveMs < MOVE_EVERY_MS) return;
    this.lastMoveMs = now;
    this.send({ type: 'pointerMove', x: p.x, y: p.y });
  }

  private wheel(e: WheelEvent): void {
    const hit = this.hitAt(e.clientX, e.clientY);
    // A preview lets the panel scroll unless the wheel is the flow's: a PC's, or over a list.
    if (this.preview && (!this.enabled() || (this.host.ctx.device.type !== 'pc' && !this.scrolls(hit)))) return;
    e.preventDefault();
    if (e.deltaY === 0) return;
    const p = this.toDevice(e.clientX, e.clientY);
    if (hit.kind === 'element' && this.scrolls(hit)) {
      this.prepareScroll(hit);
      this.scrollBy(hit, e.deltaY / this.scale());
      return;
    }
    const target = this.target(hit);
    if (target) this.send({ type: 'wheel', direction: e.deltaY < 0 ? 'up' : 'down', target, x: p.x, y: p.y });
  }

  // ------------------------------------------------------------ gestures

  private gesture(g: Gesture): void {
    const hit = this.downHit;
    const p = this.downDevice;
    if (g.kind === 'drag') return this.drag(g.dx, g.dy);
    if (g.kind === 'dragEnd') return;
    if (g.kind === 'longPress') {
      this.press(hit, false);
      // A hold in the corner may be the hidden gesture: opening the menu never fires a rule.
      if (this.cornerDown) return;
    }
    if (hit.kind === 'key') {
      if (g.kind === 'tap' || g.kind === 'doubleTap') this.typeKey(hit);
      return;
    }
    const target = this.target(hit);
    if (!target) return;
    if (g.kind === 'swipe') {
      if (hit.kind === 'element' && this.scrolls(hit)) return;
      this.send({ type: 'swipe', direction: g.direction, target, x: p.x, y: p.y });
      return;
    }
    this.send({ type: 'pointer', gesture: g.kind, target, x: p.x, y: p.y });
  }

  private press(hit: Hit, down: boolean): void {
    this.pressed.value = down && hit.kind === 'element' ? hit.elementId : null;
    this.pressedKey.value = down && hit.kind === 'key' ? hit.id : null;
    this.notificationPressed.value = down && hit.kind === 'notification';
  }

  private typeKey(hit: Extract<Hit, { kind: 'key' }>): void {
    if (hit.value === null) return;
    this.send({ type: 'key', key: keyValue(hit.value), ctrl: false, alt: false, shift: false, meta: false });
  }

  // ------------------------------------------------------------ scrolling lists and conversations

  private scrolls(hit: Hit): hit is Extract<Hit, { kind: 'element' }> {
    if (hit.kind !== 'element') return false;
    const t = hit.node.dataset['type'];
    return t === 'list' || t === 'conversation';
  }

  private prepareScroll(hit: Hit): void {
    if (!this.scrolls(hit)) return;
    const s = this.host.state;
    const found = this.host.ctx.elements.get(hit.elementId);
    this.scrollBase = found ? (s.screenStates[found.screen.id]?.scroll[hit.elementId] ?? 0) : 0;
    const inner = hit.node.firstElementChild as HTMLElement | null;
    // offsetHeight and clientHeight are in device pixels: the stage scale is a transform.
    this.scrollMax = inner ? Math.max(0, (hit.node.dataset['type'] === 'list' ? inner.offsetHeight - hit.node.clientHeight : inner.scrollHeight - inner.clientHeight)) : 0;
  }

  private drag(dx: number, dy: number): void {
    const hit = this.downHit;
    if (!this.scrolls(hit)) return;
    // A list moves with the finger; a conversation counts from its end, so dragging down shows older messages.
    const d = dy / this.scale();
    const offset = hit.node.dataset['type'] === 'list' ? this.scrollBase - d : this.scrollBase + d;
    this.setScroll(hit, offset);
    void dx;
  }

  private scrollBy(hit: Extract<Hit, { kind: 'element' }>, deltaDevice: number): void {
    const offset = hit.node.dataset['type'] === 'list' ? this.scrollBase + deltaDevice : this.scrollBase - deltaDevice;
    this.setScroll(hit, offset);
  }

  private setScroll(hit: Extract<Hit, { kind: 'element' }>, raw: number): void {
    const offset = Math.round(Math.max(0, Math.min(this.scrollMax, raw)));
    const found = this.host.ctx.elements.get(hit.elementId);
    const now = found ? (this.host.state.screenStates[found.screen.id]?.scroll[hit.elementId] ?? 0) : 0;
    if (offset !== now) this.send({ type: 'scroll', elementId: hit.elementId, offset });
  }

  // ------------------------------------------------------------ keyboard

  private keyDown(e: KeyboardEvent): void {
    // Typed into a field over the stage (Reemparejar's code): it is not the flow's.
    if (this.outside(e)) return;
    this.held.add(e.key);
    this.checkKeysGesture();
    if (this.menuOpen.value) return;
    // The browser keeps its own reserved shortcuts; the rest belong to the flow.
    if (e.key !== 'F11' && e.key !== 'F5') e.preventDefault();
    if (e.repeat && !isRepeatable(e.key)) return;
    this.send({ type: 'key', key: physicalKey(e), code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
  }

  private keyUp(e: KeyboardEvent): void {
    if (this.outside(e)) return;
    this.held.delete(e.key);
    this.checkKeysGesture();
  }

  /** A key meant for a control laid over the stage, not for the device. */
  private outside(e: KeyboardEvent): boolean {
    const target = e.target;
    return target instanceof Element && !this.root.contains(target) && target.closest('input, textarea, select, button, [role="dialog"]') !== null;
  }

  // ------------------------------------------------------------ hidden gesture

  private startCorner(): void {
    this.cancelCorner();
    const ms = this.host.ctx.device.simulation.hiddenGesture.holdUs / 1000;
    this.cornerTimer = setTimeout(() => this.openMenu(), ms);
  }

  private cancelCorner(): void {
    if (this.cornerTimer) clearTimeout(this.cornerTimer);
    this.cornerTimer = null;
  }

  private checkKeysGesture(): void {
    if (this.preview) return;
    const keys = this.host.ctx.device.simulation.hiddenGesture.keys;
    const all = keys.length > 0 && keys.every((k) => this.held.has(k));
    if (all && !this.keysTimer) {
      this.keysTimer = setTimeout(() => {
        this.keysTimer = null;
        this.openMenu();
      }, this.host.ctx.device.simulation.hiddenGesture.holdUs / 1000);
    } else if (!all && this.keysTimer) {
      clearTimeout(this.keysTimer);
      this.keysTimer = null;
    }
  }

  private openMenu(): void {
    this.touch.cancel();
    this.mouse = null;
    this.press(this.downHit, false);
    this.menuOpen.value = true;
  }

  closeMenu(): void {
    this.menuOpen.value = false;
  }
}

/** Where a device's screen is on the page, from its drawn box: the place and scale of a contained stage. */
export function rectFit(rect: Pick<DOMRect, 'left' | 'top' | 'width'>, deviceWidth: number): { scale: number; x: number; y: number } {
  return { scale: deviceWidth > 0 ? rect.width / deviceWidth : 1, x: rect.left, y: rect.top };
}

/** Held keys that repeat in a text: letters, Backspace, arrows. Modifiers alone do not. */
function isRepeatable(key: string): boolean {
  return [...key].length === 1 || key === 'Backspace' || key.startsWith('Arrow');
}

/**
 * With an input method (IME) on, the browser gives a keystroke as "Process"
 * (or as part of a composition): the composition is ignored and each press is
 * a step of the script (spec, 2026-11-25), as the key that was pressed.
 */
export function physicalKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'isComposing' | 'shiftKey'>): string {
  if (e.key !== 'Process' && !(e.isComposing && [...e.key].length !== 1)) return e.key;
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
  if (letter) return e.shiftKey ? letter : letter.toLowerCase();
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code)?.[1];
  if (digit) return digit;
  if (e.code === 'Space') return ' ';
  return e.key;
}
