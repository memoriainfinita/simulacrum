// SPDX-License-Identifier: GPL-3.0-or-later
// The flow engine: a pure reducer. step(ctx, state, input) returns the next
// state and a list of effects; it never reads the time or sets timers.
// nextWake(ctx, state) tells the host when the next scheduled instant is.
import type { Action, Condition, Element, Rule, RuleEvent, Screen, Transition } from '../model/schema.ts';
import { pauseClock, sceneTimeAt, startClock, stoppedClock, type SceneClock } from '../clock/sceneClock.ts';
import { ENGINE_VERSION } from '../format/versions.ts';
import { notice, type NoticeCode } from '../notice.ts';
import { applyOp, createStore, resetVariables, validValue, type Value, type VarOp } from '../vars/store.ts';
import { clampSystem, isSystemVariable, SYSTEM_VARIABLES, type SystemVariableId } from '../vars/system.ts';
import type { EngineContext } from './context.ts';
import { isTypingKey, scriptSteps } from './typing.ts';
import { testCondition } from './view.ts';
import type {
  ActiveScreen,
  ClockCommand,
  ConversationState,
  DeviceState,
  Effect,
  EngineInput,
  PointerTarget,
  ScreenState,
  StepResult,
} from './types.ts';

// ================================================================ creation

export interface CreateOptions {
  takeId?: string | null;
  mode?: 'simulation' | 'preview';
  /** Clock starts by itself: "one device, no operator", and preview. */
  autoStart?: boolean;
  /** Preview can start from any screen. */
  startScreenId?: string;
  centralUs: number;
  /** Run of the take, given by the operator's reset. */
  run?: number;
  /** Sequence counters carried over a reset: other devices already know the old numbers. */
  counters?: { varSeq: number; messageSeq: number; soundSeq: number };
}

export function createDeviceState(ctx: EngineContext, options: CreateOptions): DeviceState {
  const mode = options.mode ?? 'simulation';
  const takeId = options.takeId ?? null;
  const take = takeId === null ? undefined : ctx.scene.takes.find((t) => t.id === takeId);
  const initial: Record<string, Value> = {};
  for (const def of ctx.variables.values()) initial[def.id] = def.initial;
  for (const [id, value] of Object.entries(take?.initial.variables ?? {})) if (id in initial) initial[id] = value;

  const startScreen =
    options.startScreenId ?? take?.initial.startScreens[ctx.device.id] ?? ctx.participant.startScreenId;
  const autoStart = options.autoStart ?? mode === 'preview';
  let clock: SceneClock = stoppedClock();
  // Without an operator the clock may wait a moment after entering the simulation (AH).
  if (autoStart) clock = startClock(clock, options.centralUs, mode === 'preview' ? 0 : ctx.preRollUs + ctx.device.simulation.autoStartDelayUs);
  const counters = options.counters ?? { varSeq: 0, messageSeq: 0, soundSeq: 0 };
  const run = options.run ?? 0;

  return {
    engineVersion: ENGINE_VERSION,
    sceneId: ctx.scene.id,
    deviceId: ctx.device.id,
    takeId,
    mode,
    autoStart,
    run,
    origin: { centralUs: options.centralUs, startScreenId: options.startScreenId ?? null, run, ...counters },
    centralUs: options.centralUs,
    clock,
    pauseAtCentralUs: null,
    cursor: { atUs: 0, fired: [] },
    started: false,
    screen: { id: startScreen, enteredAtUs: 0 },
    popup: null,
    history: [],
    screenStates: {},
    focus: null,
    vars: createStore(initial),
    varSeq: counters.varSeq,
    messageSeq: counters.messageSeq,
    receivedMessages: [],
    seenEnvelopes: [],
    sounds: [],
    soundSeq: counters.soundSeq,
    videos: [],
    notification: null,
    theme: null,
    brightness: 1,
    pointer: null,
    hover: null,
  };
}

// ================================================================ step

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Applies one input. Time first advances to the input's instant; timers due by then fire before the input. */
export function step(ctx: EngineContext, state: DeviceState, input: EngineInput): StepResult {
  const run = new Run(ctx, clone(state));
  run.advance(input.centralUs);
  run.input(input);
  return { state: run.s, effects: run.effects };
}

/** Next central-time instant at which something is scheduled, or null if nothing is. */
export function nextWake(ctx: EngineContext, state: DeviceState): number | null {
  if (!state.clock.running) return null;
  const run = new Run(ctx, state);
  const now = sceneTimeAt(state.clock, state.centralUs);
  let best: number | null = null;
  for (const t of run.timers()) {
    if (t.atUs < state.cursor.atUs || (t.atUs === state.cursor.atUs && state.cursor.fired.includes(t.key))) continue;
    const at = Math.max(t.atUs, now);
    if (best === null || at < best) best = at;
  }
  // The slate ends at 00:00: wake then to start the take.
  if (best === null && now < 0) best = 0;
  let central = best === null ? null : state.clock.anchorUs + (best - state.clock.baseUs);
  const pause = state.pauseAtCentralUs;
  if (pause !== null && (central === null || pause < central)) central = Math.max(pause, state.centralUs);
  return central;
}

// ================================================================ internals

interface Timer {
  atUs: number;
  /** Order among timers of the same instant. */
  priority: number;
  key: string;
  /** `depth`: chain depth of whatever scheduled it at this same instant, or 0. */
  fire: (depth: number) => void;
}

type DispatchEvent =
  | { kind: 'rule'; event: RuleEvent; levels: Level[]; depth: number }
  /** Not tied to a touch: its levels are read when it runs, not when it is queued. */
  | { kind: 'broadcast'; event: RuleEvent; depth: number }
  | { kind: 'screenShown'; screenId: string; depth: number };

interface Level {
  rules: readonly Rule[];
}

const NEUTRAL_ELEMENTS = new Set(['field', 'conversation', 'list']);
const TYPING_ELEMENTS = new Set(['field', 'conversation']);

class Run {
  effects: Effect[] = [];
  private queue: DispatchEvent[] = [];
  private chainWarned = false;
  /** Scene time of the instant being processed. */
  private at = 0;
  /**
   * Chain depth of timers created during this step, by key. A timer due at the
   * instant it was created (a sound of zero length) continues the chain that
   * created it, so the chain limit also stops loops that go through timers.
   */
  private spawned = new Map<string, number>();

  constructor(
    readonly ctx: EngineContext,
    readonly s: DeviceState,
  ) {}

  // ------------------------------------------------------------ time

  advance(centralUs: number): void {
    const s = this.s;
    if (centralUs > s.centralUs) s.centralUs = centralUs;
    if (!s.clock.running) {
      this.at = sceneTimeAt(s.clock, s.centralUs);
      return;
    }
    // A scheduled "Parar" that is due stops time at its instant.
    const pauseAt = s.pauseAtCentralUs !== null && s.pauseAtCentralUs <= s.centralUs ? s.pauseAtCentralUs : null;
    const target = sceneTimeAt(s.clock, pauseAt ?? s.centralUs);

    for (;;) {
      const cursor = s.cursor;
      let next: Timer | null = null;
      for (const t of this.timers()) {
        if (t.atUs > target || t.atUs < cursor.atUs) continue;
        if (t.atUs === cursor.atUs && cursor.fired.includes(t.key)) continue;
        if (!next || t.atUs < next.atUs || (t.atUs === next.atUs && t.priority < next.priority)) next = t;
      }
      if (!next) break;
      if (next.atUs > cursor.atUs) s.cursor = { atUs: next.atUs, fired: [] };
      s.cursor.fired.push(next.key);
      this.at = next.atUs;
      next.fire(this.spawned.get(next.key) ?? 0);
      this.drain();
    }
    this.at = target;
    if (target > s.cursor.atUs) s.cursor = { atUs: target, fired: [] };
    if (pauseAt !== null) {
      s.clock = pauseClock(s.clock, pauseAt);
      s.pauseAtCentralUs = null;
      this.at = sceneTimeAt(s.clock, s.centralUs);
    }
  }

  /** All scheduled instants, derived from the state; nothing is stored as a timer. */
  timers(): Timer[] {
    const s = this.s;
    const out: Timer[] = [];
    if (!s.started) {
      out.push({ atUs: 0, priority: 0, key: 'start', fire: () => this.startTake() });
      return out;
    }
    // Scene time: device rules.
    this.ctx.participant.rules.forEach((rule, i) => {
      if (rule.event.type !== 'sceneTime') return;
      out.push({
        atUs: rule.event.atUs,
        priority: 1000 + i,
        key: `scene:${rule.id}`,
        fire: (depth) => this.fireRule(rule, depth),
      });
    });
    // Time on screen: the base screen keeps counting under a popup.
    for (const active of [s.screen, s.popup]) {
      if (!active) continue;
      const screen = this.ctx.screens.get(active.id);
      screen?.rules.forEach((rule, i) => {
        if (rule.event.type !== 'screenTime') return;
        out.push({
          atUs: active.enteredAtUs + rule.event.atUs,
          priority: 2000 + (active === s.popup ? 500 : 0) + i,
          key: screenTimerKey(active, rule),
          fire: (depth) => this.fireRule(rule, depth),
        });
      });
    }
    // Conversation items, sounds, videos and the notification.
    for (const [screenId, st] of Object.entries(s.screenStates)) {
      for (const [elementId, conv] of Object.entries(st.conversations)) {
        if (!conv.pending) continue;
        const index = conv.pending.index;
        out.push({
          atUs: conv.pending.atUs,
          priority: 3000,
          key: `conv:${screenId}:${elementId}:${index}`,
          fire: (depth) => this.revealItem(screenId, elementId, index, depth),
        });
      }
    }
    for (const sound of s.sounds) {
      const duration = this.ctx.media.get(sound.mediaId)?.durationUs;
      if (sound.loop || duration === undefined) continue;
      out.push({
        atUs: sound.startedAtUs + duration,
        priority: 4000,
        key: `sound:${sound.key}`,
        fire: (depth) => this.soundEnded(sound.key, depth),
      });
    }
    for (const video of s.videos) {
      const duration = this.ctx.media.get(video.mediaId)?.durationUs;
      if (video.loop || duration === undefined) continue;
      out.push({
        atUs: video.startedAtUs + duration,
        priority: 4500,
        key: `video:${video.elementId}@${video.startedAtUs}`,
        fire: (depth) => this.videoEnded(video.elementId, depth),
      });
    }
    if (s.notification) {
      out.push({ atUs: s.notification.untilUs, priority: 5000, key: `notification@${s.notification.shownAtUs}`, fire: () => this.hideNotification() });
    }
    return out;
  }

  private centralOf(sceneUs: number): number {
    const c = this.s.clock;
    return c.running ? c.anchorUs + (sceneUs - c.baseUs) : this.s.centralUs;
  }

  // ------------------------------------------------------------ inputs

  input(input: EngineInput): void {
    const s = this.s;
    const ctx = this.ctx;

    switch (input.type) {
      case 'advance':
        return;
      case 'clock':
        return this.clockCommand(input.command);
      case 'restartTake':
        return this.restartDevice();
      case 'variableOp':
        return this.remoteVariable(input.op);
      case 'message':
        return this.message(input.envelope);
      default:
        break;
    }
    // Before 00:00 (waiting for the start, or the slate) the actor's inputs and
    // the operator's commands are recorded in the log but change nothing.
    if (!s.started) return;

    switch (input.type) {
      case 'command':
        return this.broadcast({ type: 'remoteCommand', commandId: input.commandId });
      case 'pointerMove':
        s.pointer = { x: input.x, y: input.y };
        return;
      case 'scroll': {
        const found = ctx.elements.get(input.elementId);
        if (found) this.screenState(found.screen.id).scroll[input.elementId] = input.offset;
        return;
      }
      case 'pointer': {
        s.pointer = { x: input.x, y: input.y };
        if (input.gesture === 'hoverEnter' && input.target.kind === 'element') s.hover = input.target.elementId;
        if (input.gesture === 'hoverLeave' && input.target.kind === 'element' && s.hover === input.target.elementId) s.hover = null;
        if (input.target.kind === 'notification') {
          if ((input.gesture === 'tap' || input.gesture === 'click') && s.notification) this.notificationTap();
          return;
        }
        const resolved = this.resolveTarget(input.target);
        if (!resolved) return;
        const press = input.gesture === 'tap' || input.gesture === 'click';
        // A field or a conversation takes the focus; touching anything else releases it.
        if (press) s.focus = resolved.element && TYPING_ELEMENTS.has(resolved.element.type) ? resolved.element.id : null;
        const matched = this.pointerEvent({ type: input.gesture } as RuleEvent, resolved);
        if (press && resolved.element?.type === 'touchZone' && resolved.element.feedback === 'flash') this.effects.push({ type: 'touchFlash', x: input.x, y: input.y });
        if (!matched && press && !(resolved.element && NEUTRAL_ELEMENTS.has(resolved.element.type))) {
          this.undefinedTap(input.x, input.y);
        }
        return;
      }
      case 'swipe':
      case 'wheel': {
        s.pointer = { x: input.x, y: input.y };
        const resolved = this.resolveTarget(input.target);
        if (!resolved) return;
        // Lists and conversations scroll themselves: no swipe or wheel event inside them.
        if (resolved.element && (resolved.element.type === 'list' || resolved.element.type === 'conversation')) return;
        const event: RuleEvent = input.type === 'swipe' ? { type: 'swipe', direction: input.direction } : { type: 'wheel', direction: input.direction };
        this.pointerEvent(event, resolved);
        return;
      }
      case 'key':
        return this.key(input);
      case 'back':
        return this.backInput();
    }
  }

  private clockCommand(command: ClockCommand): void {
    const s = this.s;
    switch (command.kind) {
      case 'start':
        // Iniciar before a scheduled Parar has come cancels it.
        s.pauseAtCentralUs = null;
        s.clock = startClock(s.clock, command.atCentralUs, this.ctx.preRollUs);
        break;
      case 'pause':
        if (!s.clock.running) break;
        if (command.atCentralUs > s.centralUs) {
          s.pauseAtCentralUs = command.atCentralUs;
        } else {
          // Arrived after its instant: pausing in the past would take scene time
          // back over signals already fired, so it pauses now and says so.
          if (command.atCentralUs < s.centralUs) this.note('clockCommandLate', { kind: 'pause', lateUs: s.centralUs - command.atCentralUs });
          s.pauseAtCentralUs = null;
          s.clock = pauseClock(s.clock, s.centralUs);
        }
        break;
      case 'reset':
        return this.resetTake(command.run, command.takeId);
    }
    // Starting in the future: nothing to process until then.
    this.advance(s.centralUs);
  }

  /** Stops what is playing on screen; used by both restarts. */
  private stopPresentation(): void {
    const s = this.s;
    const stopped = s.sounds.map((x) => x.key);
    if (stopped.length) this.effects.push({ type: 'stopSound', keys: stopped });
    for (const v of s.videos) this.effects.push({ type: 'stopVideo', elementId: v.elementId });
    if (s.notification) this.effects.push({ type: 'hideNotification' });
  }

  private counters() {
    const s = this.s;
    // Counters survive restarts: other devices and the runtime already know
    // the old sequence numbers and would take new ones as repeats.
    return { varSeq: s.varSeq, messageSeq: s.messageSeq, soundSeq: s.soundSeq };
  }

  /** Full reset from the operator, on every device: initial state of the take, new run. */
  private resetTake(run: number, takeId: string | null | undefined): void {
    const s = this.s;
    this.stopPresentation();
    const fresh = createDeviceState(this.ctx, {
      takeId: takeId === undefined ? s.takeId : takeId,
      mode: s.mode,
      autoStart: s.autoStart,
      centralUs: s.centralUs,
      run,
      ...(s.origin.startScreenId !== null ? { startScreenId: s.origin.startScreenId } : {}),
      counters: this.counters(),
    });
    Object.assign(s, fresh);
    this.queue = [];
    this.spawned.clear();
    this.advance(s.centralUs);
  }

  /**
   * "Reiniciar toma" on this device only: its flow starts again from the start
   * screen and joins the scene clock where it is. Shared variables are kept,
   * as the other devices keep them; system variables go back to their start.
   */
  private restartDevice(): void {
    const s = this.s;
    this.stopPresentation();
    const fresh = createDeviceState(this.ctx, {
      takeId: s.takeId,
      mode: s.mode,
      autoStart: false,
      centralUs: s.centralUs,
      run: s.run,
      ...(s.origin.startScreenId !== null ? { startScreenId: s.origin.startScreenId } : {}),
      counters: this.counters(),
    });
    const wasStarted = s.started;
    Object.assign(s, fresh, {
      autoStart: s.autoStart,
      origin: s.origin,
      clock: s.clock,
      pauseAtCentralUs: s.pauseAtCentralUs,
      vars: resetVariables(s.vars, SYSTEM_VARIABLES),
      // Messages already received stay received: a Conversation item that waits for one does not wait forever.
      receivedMessages: s.receivedMessages,
      seenEnvelopes: s.seenEnvelopes,
    });
    this.queue = [];
    this.spawned.clear();
    if (wasStarted) {
      // Signals before now are not fired again: the flow joins the scene.
      const now = sceneTimeAt(s.clock, s.centralUs);
      s.started = true;
      s.cursor = { atUs: now, fired: [] };
      s.screen = { id: s.screen.id, enteredAtUs: now };
      this.at = now;
      this.enter(s.screen, 0);
      this.drain();
    }
    this.advance(s.centralUs);
  }

  private resolveTarget(target: PointerTarget): { screen: Screen; element?: Element } | null {
    const s = this.s;
    const top = s.popup ?? s.screen;
    const topScreen = this.ctx.screens.get(top.id);
    if (!topScreen) return null;
    if (target.kind === 'screen') return { screen: topScreen };
    if (target.kind !== 'element') return null;
    const found = this.ctx.elements.get(target.elementId);
    // Under a popup the screen below does not receive touches.
    if (!found || found.screen.id !== top.id) return null;
    if (found.element.visibleWhen && !this.test(found.element.visibleWhen)) return null;
    return { screen: topScreen, element: found.element };
  }

  private pointerEvent(event: RuleEvent, at: { screen: Screen; element?: Element }): boolean {
    const levels: Level[] = [];
    if (at.element) levels.push({ rules: at.element.rules });
    levels.push({ rules: at.screen.rules }, { rules: this.ctx.participant.rules });
    const matched = this.dispatch({ kind: 'rule', event, levels, depth: 0 });
    this.drain();
    return matched;
  }

  private undefinedTap(x: number, y: number): void {
    const response = this.ctx.device.simulation.undefinedTap;
    if (response === 'none') return;
    if (response === 'vibrate' && (this.ctx.device.type === 'pc' || this.ctx.device.type === 'monitor')) return;
    this.effects.push({ type: 'undefinedTap', response, x, y });
  }

  private key(input: Extract<EngineInput, { type: 'key' }>): void {
    const s = this.s;
    const focus = s.focus === null ? undefined : this.ctx.elements.get(s.focus);
    const top = s.popup ?? s.screen;
    // A focused field takes every key: key rules do not fire while typing.
    if (focus && focus.screen.id === top.id && TYPING_ELEMENTS.has(focus.element.type)) {
      if (!this.ctx.device.simulation.scripted) {
        const st = this.screenState(focus.screen.id);
        const free = (st.free ??= {});
        const text = free[focus.element.id] ?? '';
        if (input.key === 'Backspace') free[focus.element.id] = [...text].slice(0, -1).join('');
        else if (input.key === 'Enter') {
          if (text !== '') this.textSent(focus.screen, focus.element);
        } else if (isTypingKey(input.key, input.ctrl, input.meta)) free[focus.element.id] = text + input.key;
        return;
      }
      const script = this.scriptOf(focus.screen.id, focus.element);
      const total = scriptSteps(script, this.ctx.device.simulation.scriptedTyping, this.ctx.locale).length;
      const st = this.screenState(focus.screen.id);
      const typed = st.typed[focus.element.id] ?? 0;
      if (input.key === 'Backspace') st.typed[focus.element.id] = Math.max(0, typed - 1);
      else if (input.key === 'Enter') {
        if (total > 0 && typed >= total) this.textSent(focus.screen, focus.element);
      } else if (isTypingKey(input.key, input.ctrl, input.meta)) st.typed[focus.element.id] = Math.min(total, typed + 1);
      return;
    }
    const screen = this.ctx.screens.get(top.id);
    if (!screen) return;
    const combo = { key: input.key, ctrl: input.ctrl, alt: input.alt, shift: input.shift, meta: input.meta, ...(input.code === undefined ? {} : { code: input.code }) };
    this.dispatch({ kind: 'rule', event: { type: 'key', combo }, levels: [{ rules: screen.rules }, { rules: this.ctx.participant.rules }], depth: 0 });
    this.drain();
  }

  private textSent(screen: Screen, element: Element): void {
    // What was typed freely leaves the field, whatever the element was waiting for.
    const free = this.screenState(screen.id).free;
    if (free) delete free[element.id];
    if (element.type === 'conversation') {
      const conv = this.conversation(screen.id, element.id);
      const next = element.items[conv.revealed];
      if (next && next.from === 'actor' && next.arrival.after === 'textSent') {
        const st = this.screenState(screen.id);
        st.typed[element.id] = 0;
        conv.pending = null;
        this.revealItem(screen.id, element.id, conv.revealed);
      }
      // A contact reply that waits for the actor's text comes now, after its "typing…".
      const reply = element.items[conv.revealed];
      if (reply && reply.from === 'contact' && reply.arrival.after === 'textSent' && !conv.pending) {
        conv.pending = { index: conv.revealed, atUs: this.at + reply.typingUs, typingFromUs: this.at };
      }
    }
    this.dispatch({
      kind: 'rule',
      event: { type: 'textSent' },
      levels: [{ rules: element.rules }, { rules: screen.rules }, { rules: this.ctx.participant.rules }],
      depth: 0,
    });
    this.drain();
  }

  private backInput(): void {
    const s = this.s;
    const top = this.ctx.screens.get((s.popup ?? s.screen).id);
    const matched = this.dispatch({
      kind: 'rule',
      event: { type: 'back' },
      levels: [{ rules: top?.rules ?? [] }, { rules: this.ctx.participant.rules }],
      depth: 0,
    });
    // Without a rule for Volver: close the popup, or go to the previous screen.
    if (!matched) this.goBack(0);
    this.drain();
  }

  private remoteVariable(op: VarOp): void {
    const s = this.s;
    if (op.deviceId === s.deviceId || isSystemVariable(op.variableId)) return;
    if (op.run !== s.run) return this.note('otherRun', { kind: 'variable', id: op.variableId });
    const def = this.ctx.variables.get(op.variableId);
    if (!def) return;
    if (op.kind === 'set' && !validValue(def, op.value)) return this.note('variableTypeMismatch', { variableId: op.variableId });
    const result = applyOp(s.vars, op);
    s.vars = result.store;
    // Before 00:00 the value is kept, so every device agrees, but no rule runs.
    // Fires once, and only if the final value changed after reconciling.
    if (!result.changed || !s.started) return;
    this.broadcast({ type: 'variableChanged', variableId: op.variableId }, op.depth ?? 0);
    this.advance(s.centralUs);
  }

  private message(envelope: Extract<EngineInput, { type: 'message' }>['envelope']): void {
    const s = this.s;
    if (envelope.to !== s.deviceId) return;
    if (envelope.run !== s.run) return this.note('otherRun', { kind: 'message', id: envelope.messageId });
    const key = `${envelope.from}:${envelope.seq}`;
    if (s.seenEnvelopes.includes(key)) return;
    s.seenEnvelopes.push(key);
    if (!s.started) return this.note('messageDropped', { messageId: envelope.messageId, reason: 'beforeStart' });
    const delay = s.centralUs - envelope.sentAtUs;
    if (delay > this.ctx.maxMessageDelayUs) {
      return this.note('messageDropped', { messageId: envelope.messageId, delayUs: delay, reason: 'late' });
    }
    if (!s.receivedMessages.includes(envelope.messageId)) s.receivedMessages.push(envelope.messageId);
    for (const [screenId, st] of Object.entries(s.screenStates)) {
      for (const elementId of Object.keys(st.conversations)) this.scheduleNext(screenId, elementId);
    }
    this.broadcast({ type: 'messageReceived', messageId: envelope.messageId }, envelope.depth ?? 0);
    // What it scheduled for this same instant goes on with its chain.
    this.advance(s.centralUs);
  }

  /** Events not tied to a touch reach the popup, the screen below it and the device. */
  private broadcast(event: RuleEvent, depth = 0): void {
    this.enqueue({ kind: 'broadcast', event, depth });
    this.drain();
  }

  // ------------------------------------------------------------ rules

  private drain(): void {
    while (this.queue.length) {
      const next = this.queue.shift()!;
      this.dispatch(next);
    }
  }

  private enqueue(event: DispatchEvent): void {
    if (event.depth > this.ctx.chainLimit) {
      if (!this.chainWarned) this.note('chainLimit', { limit: this.ctx.chainLimit });
      this.chainWarned = true;
      return;
    }
    this.queue.push(event);
  }

  /** From the concrete to the general; every matching rule runs; one that navigates ends the event. */
  private dispatch(ev: DispatchEvent): boolean {
    if (ev.kind === 'screenShown') {
      const s = this.s;
      // Left again before its turn came: it is no longer shown.
      if (ev.screenId !== s.screen.id && ev.screenId !== s.popup?.id) return false;
      const screen = this.ctx.screens.get(ev.screenId);
      if (!screen) return false;
      return this.runLevels({ type: 'screenShown' }, [{ rules: screen.rules }, { rules: this.ctx.participant.rules }], ev.depth);
    }
    if (ev.kind === 'broadcast') return this.runLevels(ev.event, this.broadcastLevels(), ev.depth);
    return this.runLevels(ev.event, ev.levels, ev.depth);
  }

  private runLevels(event: RuleEvent, levels: Level[], depth: number): boolean {
    let matched = false;
    for (const level of levels) {
      for (const rule of level.rules) {
        if (!sameEvent(rule.event, event)) continue;
        if (rule.condition && !this.test(rule.condition)) continue;
        matched = true;
        if (this.runActions(rule.actions, depth)) return true;
      }
    }
    return matched;
  }

  private fireRule(rule: Rule, depth: number): void {
    if (rule.condition && !this.test(rule.condition)) return;
    this.runActions(rule.actions, depth);
  }

  /** Runs a rule's actions in order. Returns true if one of them navigated. */
  private runActions(actions: readonly Action[], depth: number): boolean {
    let navigated = false;
    for (const action of actions) {
      if (this.runAction(action, depth)) navigated = true;
    }
    return navigated;
  }

  private runAction(action: Action, depth: number): boolean {
    const s = this.s;
    const ctx = this.ctx;
    switch (action.type) {
      case 'goTo': {
        const screen = ctx.screens.get(action.screenId);
        if (!screen) return this.broken('screen', action.screenId);
        this.goTo(screen, action.transition ?? 'system', depth);
        return true;
      }
      case 'back':
        return this.goBack(depth);
      case 'closePopup':
        return this.closePopup();
      case 'setVariable':
      case 'incrementVariable': {
        const def = ctx.variables.get(action.variableId);
        if (!def) return this.broken('variable', action.variableId);
        const value = action.type === 'setVariable' ? action.value : action.by;
        if (action.type === 'setVariable' ? !validValue(def, value) : def.type !== 'number') {
          this.note('variableTypeMismatch', { variableId: action.variableId });
          return false;
        }
        // A system variable stays in its range: the write is the value it ends at.
        const system = isSystemVariable(action.variableId) && typeof value === 'number';
        const current = s.vars.values[action.variableId];
        const clamped = system ? clampSystem(action.variableId as SystemVariableId, action.type === 'setVariable' ? value : Number(current) + value) : null;
        const op: VarOp = {
          variableId: action.variableId,
          deviceId: s.deviceId,
          atUs: this.centralOf(this.at),
          seq: ++s.varSeq,
          run: s.run,
          kind: clamped !== null || action.type === 'setVariable' ? 'set' : 'increment',
          value: clamped ?? value,
          depth: depth + 1,
        };
        const result = applyOp(s.vars, op);
        s.vars = result.store;
        if (!isSystemVariable(op.variableId)) this.effects.push({ type: 'broadcastVariable', op });
        if (result.changed) {
          this.enqueue({ kind: 'broadcast', event: { type: 'variableChanged', variableId: op.variableId }, depth: depth + 1 });
        }
        return false;
      }
      case 'if':
        return this.runActions(this.test(action.condition) ? action.then : action.else, depth);
      case 'sendMessage': {
        const def = ctx.messages.get(action.messageId);
        if (!def) return this.broken('message', action.messageId);
        if (def.to === s.deviceId) return false;
        this.effects.push({
          type: 'sendMessage',
          envelope: { messageId: def.id, from: s.deviceId, to: def.to, sentAtUs: this.centralOf(this.at), seq: ++s.messageSeq, run: s.run, depth: depth + 1 },
        });
        return false;
      }
      case 'notify': {
        // A new notification replaces the one showing.
        s.notification = { action, shownAtUs: this.at, untilUs: this.at + (action.durationUs ?? ctx.notificationUs) };
        this.effects.push({ type: 'notify', atUs: this.at });
        return false;
      }
      case 'playSound': {
        const media = ctx.media.get(action.mediaId);
        if (!media) return this.broken('media', action.mediaId);
        if (!action.loop && media.durationUs === undefined) this.note('mediaWithoutDuration', { mediaId: media.id });
        const key = ++s.soundSeq;
        s.sounds.push({ key, mediaId: media.id, startedAtUs: this.at, loop: action.loop });
        this.spawned.set(`sound:${key}`, depth + 1);
        this.effects.push({ type: 'playSound', key, mediaId: media.id, offsetUs: 0, loop: action.loop });
        return false;
      }
      case 'stopSound': {
        const keys = s.sounds.filter((x) => action.mediaId === undefined || x.mediaId === action.mediaId).map((x) => x.key);
        s.sounds = s.sounds.filter((x) => !keys.includes(x.key));
        if (keys.length) this.effects.push({ type: 'stopSound', keys });
        return false;
      }
      case 'playVideo': {
        const found = ctx.elements.get(action.elementId);
        if (!found || found.element.type !== 'video') return this.broken('element', action.elementId);
        const onScreen = found.screen.id === s.screen.id || found.screen.id === s.popup?.id;
        if (onScreen) this.startVideo(found.screen.id, found.element, depth);
        return false;
      }
      case 'vibrate':
        if (ctx.device.type === 'pc' || ctx.device.type === 'monitor') this.note('vibrateUnsupported', {});
        else this.effects.push({ type: 'vibrate', patternUs: action.patternUs });
        return false;
      case 'setTheme':
        s.theme = action.theme;
        this.effects.push({ type: 'theme', theme: action.theme });
        return false;
      case 'setBrightness':
        s.brightness = action.level;
        this.effects.push({ type: 'brightness', level: action.level });
        return false;
    }
  }

  private broadcastLevels(): Level[] {
    const s = this.s;
    const levels: Level[] = [];
    for (const active of [s.popup, s.screen]) {
      if (!active) continue;
      const screen = this.ctx.screens.get(active.id);
      if (!screen) continue;
      for (const element of screen.elements) levels.push({ rules: element.rules });
      levels.push({ rules: screen.rules });
    }
    levels.push({ rules: this.ctx.participant.rules });
    return levels;
  }

  test(condition: Condition): boolean {
    return testCondition(this.s, condition);
  }

  // ------------------------------------------------------------ navigation

  private goTo(screen: Screen, transition: Transition | 'system', depth: number): void {
    const s = this.s;
    const from = (s.popup ?? s.screen).id;
    const t = transition;
    if (screen.kind === 'overlay') {
      if (s.popup) this.leave(s.popup);
      s.popup = { id: screen.id, enteredAtUs: this.at };
      this.effects.push({ type: 'navigate', from, to: screen.id, overlay: true, transition: t, atUs: this.at });
      this.enter(s.popup, depth);
      return;
    }
    if (s.popup) {
      this.leave(s.popup);
      s.popup = null;
    }
    this.leave(s.screen);
    // Going to the screen already shown enters it again but adds no step to go back through.
    if (s.screen.id !== screen.id) s.history.push(s.screen.id);
    s.screen = { id: screen.id, enteredAtUs: this.at };
    this.effects.push({ type: 'navigate', from, to: screen.id, overlay: false, transition: t, atUs: this.at });
    this.enter(s.screen, depth);
  }

  /** Closes the popup or goes to the previous screen. False when there is nowhere to go. */
  private goBack(depth: number): boolean {
    const s = this.s;
    if (s.popup) return this.closePopup();
    const previous = s.history.at(-1);
    if (previous === undefined) return false;
    s.history.pop();
    const screen = this.ctx.screens.get(previous);
    if (!screen) return false;
    const from = s.screen.id;
    this.leave(s.screen);
    s.screen = { id: screen.id, enteredAtUs: this.at };
    this.effects.push({ type: 'navigate', from, to: screen.id, overlay: false, transition: 'system', atUs: this.at });
    this.enter(s.screen, depth);
    return true;
  }

  /** Closing a popup does not repeat "screen shown" for the screen below. False without a popup. */
  private closePopup(): boolean {
    const s = this.s;
    if (!s.popup) return false;
    this.leave(s.popup);
    this.effects.push({ type: 'closePopup', screenId: s.popup.id, atUs: this.at });
    s.popup = null;
    return true;
  }

  private leave(active: ActiveScreen): void {
    const s = this.s;
    const stopping = s.videos.filter((v) => v.screenId === active.id);
    for (const v of stopping) this.effects.push({ type: 'stopVideo', elementId: v.elementId });
    s.videos = s.videos.filter((v) => v.screenId !== active.id);
    const focus = s.focus === null ? undefined : this.ctx.elements.get(s.focus);
    if (focus?.screen.id === active.id) s.focus = null;
  }

  /** Entering keeps fields, scroll and conversation; video starts over and time on screen restarts. */
  private enter(active: ActiveScreen, depth: number): void {
    const screen = this.ctx.screens.get(active.id);
    if (!screen) return;
    this.screenState(screen.id);
    for (const rule of screen.rules) {
      if (rule.event.type === 'screenTime') this.spawned.set(screenTimerKey(active, rule), depth + 1);
    }
    for (const element of screen.elements) {
      if (element.type === 'video' && element.autoplay) this.startVideo(screen.id, element, depth);
      if (element.type === 'conversation') {
        const conv = this.conversation(screen.id, element.id);
        if (!conv.started) {
          conv.started = true;
          conv.lastAtUs = this.at;
          this.scheduleNext(screen.id, element.id);
        }
      }
    }
    this.enqueue({ kind: 'screenShown', screenId: screen.id, depth: depth + 1 });
  }

  private startTake(): void {
    const s = this.s;
    s.started = true;
    s.screen = { id: s.screen.id, enteredAtUs: 0 };
    this.at = 0;
    this.enter(s.screen, 0);
  }

  // ------------------------------------------------------------ media

  private startVideo(screenId: string, element: Element, depth: number): void {
    if (element.type !== 'video') return;
    const s = this.s;
    s.videos = s.videos.filter((v) => v.elementId !== element.id);
    s.videos.push({ elementId: element.id, screenId, mediaId: element.mediaId, startedAtUs: this.at, loop: element.loop });
    this.spawned.set(`video:${element.id}@${this.at}`, depth + 1);
    if (!element.loop && this.ctx.media.get(element.mediaId)?.durationUs === undefined) {
      this.note('mediaWithoutDuration', { mediaId: element.mediaId });
    }
    this.effects.push({ type: 'playVideo', elementId: element.id, mediaId: element.mediaId, offsetUs: 0, loop: element.loop });
  }

  private soundEnded(key: number, depth: number): void {
    const sound = this.s.sounds.find((x) => x.key === key);
    if (!sound) return;
    this.s.sounds = this.s.sounds.filter((x) => x.key !== key);
    this.broadcast({ type: 'mediaEnded', mediaId: sound.mediaId }, depth);
  }

  private videoEnded(elementId: string, depth: number): void {
    const video = this.s.videos.find((v) => v.elementId === elementId);
    if (!video) return;
    this.s.videos = this.s.videos.filter((v) => v.elementId !== elementId);
    this.broadcast({ type: 'mediaEnded', mediaId: video.mediaId }, depth);
  }

  private hideNotification(): void {
    if (!this.s.notification) return;
    this.s.notification = null;
    this.effects.push({ type: 'hideNotification' });
  }

  private notificationTap(): void {
    const n = this.s.notification;
    if (!n) return;
    this.hideNotification();
    this.runActions(n.action.onTap, 0);
    this.drain();
  }

  // ------------------------------------------------------------ conversation

  private conversation(screenId: string, elementId: string): ConversationState {
    const st = this.screenState(screenId);
    let conv = st.conversations[elementId];
    if (!conv) {
      conv = { revealed: 0, lastAtUs: 0, started: false, pending: null };
      st.conversations[elementId] = conv;
    }
    return conv;
  }

  /**
   * Schedules the next item. "After the previous one" counts from the last
   * arrival (for the first item, from the first entry into the screen) and
   * keeps running in scene time even when the actor is on another screen.
   * Items that wait for the actor's text are scheduled by textSent.
   */
  private scheduleNext(screenId: string, elementId: string): void {
    const found = this.ctx.elements.get(elementId);
    if (!found || found.element.type !== 'conversation') return;
    const conv = this.conversation(screenId, elementId);
    if (!conv.started || conv.pending) return;
    const index = conv.revealed;
    const item = found.element.items[index];
    if (!item) return;
    const arrival = item.arrival;
    if (arrival.after === 'previous') {
      const atUs = conv.lastAtUs + arrival.delayUs;
      conv.pending = { index, atUs, typingFromUs: Math.max(conv.lastAtUs, atUs - item.typingUs) };
    } else if (arrival.after === 'sceneTime') {
      // Never before the previous item; at once (after its "typing…") if the instant has passed.
      const from = Math.max(this.at, conv.lastAtUs);
      const atUs = Math.max(arrival.atUs, from + (arrival.atUs > from ? 0 : item.typingUs));
      conv.pending = { index, atUs, typingFromUs: Math.max(from, atUs - item.typingUs) };
    } else if (arrival.after === 'message' && this.s.receivedMessages.includes(arrival.messageId)) {
      const from = Math.max(this.at, conv.lastAtUs);
      conv.pending = { index, atUs: from + item.typingUs, typingFromUs: from };
    }
  }

  private revealItem(screenId: string, elementId: string, index: number, depth = 0): void {
    const conv = this.conversation(screenId, elementId);
    if (conv.revealed !== index) return;
    conv.revealed = index + 1;
    conv.lastAtUs = this.at;
    conv.pending = null;
    this.scheduleNext(screenId, elementId);
    const found = this.ctx.elements.get(elementId);
    if (found && found.element.type === 'conversation' && conv.revealed === found.element.items.length) {
      this.enqueue({ kind: 'rule', event: { type: 'conversationEnded' }, levels: [{ rules: found.element.rules }], depth });
    }
  }

  // ------------------------------------------------------------ helpers

  private scriptOf(screenId: string, element: Element): string {
    if (element.type === 'field') return element.script;
    if (element.type === 'conversation') {
      const conv = this.conversation(screenId, element.id);
      const next = element.items[conv.revealed];
      return next && next.from === 'actor' && next.arrival.after === 'textSent' ? next.text : '';
    }
    return '';
  }

  screenState(screenId: string): ScreenState {
    let st = this.s.screenStates[screenId];
    if (!st) {
      st = { typed: {}, scroll: {}, conversations: {} };
      this.s.screenStates[screenId] = st;
    }
    return st;
  }

  private note(code: NoticeCode, params: Record<string, string | number>): void {
    this.effects.push({ type: 'notice', notice: notice(code, params) });
  }

  private broken(kind: string, id: string): false {
    this.note('brokenReference', { kind, id });
    return false;
  }
}

const screenTimerKey = (active: ActiveScreen, rule: Rule): string => `screen:${active.id}@${active.enteredAtUs}:${rule.id}`;

export function sameEvent(rule: RuleEvent, event: RuleEvent): boolean {
  if (rule.type !== event.type) return false;
  switch (rule.type) {
    case 'swipe':
    case 'wheel':
      return rule.direction === (event as typeof rule).direction;
    case 'key': {
      const e = (event as typeof rule).combo;
      const r = rule.combo;
      if (r.ctrl !== e.ctrl || r.alt !== e.alt || r.shift !== e.shift || r.meta !== e.meta) return false;
      const modified = r.ctrl || r.alt || r.shift || r.meta;
      if (modified && r.code !== undefined && e.code !== undefined) return r.code === e.code;
      return r.key.toLowerCase() === e.key.toLowerCase();
    }
    case 'remoteCommand':
      return rule.commandId === (event as typeof rule).commandId;
    case 'variableChanged':
      return rule.variableId === (event as typeof rule).variableId;
    case 'messageReceived':
      return rule.messageId === (event as typeof rule).messageId;
    case 'mediaEnded':
      return rule.mediaId === (event as typeof rule).mediaId;
    case 'sceneTime':
    case 'screenTime':
      return false;
    default:
      return true;
  }
}
