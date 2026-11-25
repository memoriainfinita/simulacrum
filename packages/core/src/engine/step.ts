// SPDX-License-Identifier: GPL-3.0-or-later
// The flow engine: a pure reducer. step(ctx, state, input) returns the next
// state and a list of effects; it never reads the time or sets timers.
// nextWake(ctx, state) tells the host when the next scheduled instant is.
import type { Action, Condition, Element, Rule, RuleEvent, Screen, Transition } from '../model/schema.ts';
import { pauseClock, sceneTimeAt, startClock, stoppedClock, inSlate, type SceneClock } from '../clock/sceneClock.ts';
import { ENGINE_VERSION } from '../format/versions.ts';
import { notice, type NoticeCode } from '../notice.ts';
import { applyOp, createStore, validValue, type Value, type VarOp } from '../vars/store.ts';
import { isSystemVariable } from '../vars/system.ts';
import type { EngineContext } from './context.ts';
import { isTypingKey, scriptSteps } from './typing.ts';
import { testCondition } from './view.ts';
import type {
  ActiveScreen,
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
  if (autoStart) clock = startClock(clock, options.centralUs, mode === 'preview' ? 0 : ctx.slateUs);

  return {
    engineVersion: ENGINE_VERSION,
    sceneId: ctx.scene.id,
    deviceId: ctx.device.id,
    takeId,
    mode,
    autoStart,
    centralUs: options.centralUs,
    clock,
    cursor: { atUs: 0, fired: [] },
    started: false,
    screen: { id: startScreen, enteredAtUs: 0 },
    popup: null,
    history: [],
    screenStates: {},
    focus: null,
    vars: createStore(initial),
    varSeq: 0,
    messageSeq: 0,
    receivedMessages: [],
    sounds: [],
    soundSeq: 0,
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
  return best === null ? null : state.clock.anchorUs + (best - state.clock.baseUs);
}

// ================================================================ internals

interface Timer {
  atUs: number;
  /** Order among timers of the same instant. */
  priority: number;
  key: string;
  fire: () => void;
}

type DispatchEvent =
  | { kind: 'rule'; event: RuleEvent; levels: Level[]; depth: number }
  | { kind: 'screenShown'; screenId: string; depth: number };

interface Level {
  rules: readonly Rule[];
}

const NEUTRAL_ELEMENTS = new Set(['field', 'conversation', 'list']);

class Run {
  effects: Effect[] = [];
  private queue: DispatchEvent[] = [];
  private chainWarned = false;
  /** Scene time of the instant being processed. */
  private at = 0;

  constructor(
    readonly ctx: EngineContext,
    readonly s: DeviceState,
  ) {}

  // ------------------------------------------------------------ time

  advance(centralUs: number): void {
    if (centralUs > this.s.centralUs) this.s.centralUs = centralUs;
    const target = sceneTimeAt(this.s.clock, this.s.centralUs);
    this.at = target;
    if (!this.s.clock.running) return;

    for (;;) {
      const cursor = this.s.cursor;
      let next: Timer | null = null;
      for (const t of this.timers()) {
        if (t.atUs > target || t.atUs < cursor.atUs) continue;
        if (t.atUs === cursor.atUs && cursor.fired.includes(t.key)) continue;
        if (!next || t.atUs < next.atUs || (t.atUs === next.atUs && t.priority < next.priority)) next = t;
      }
      if (!next) break;
      if (next.atUs > cursor.atUs) this.s.cursor = { atUs: next.atUs, fired: [] };
      this.s.cursor.fired.push(next.key);
      this.at = next.atUs;
      next.fire();
      this.drain();
    }
    this.at = target;
    if (target > this.s.cursor.atUs) this.s.cursor = { atUs: target, fired: [] };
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
        fire: () => this.fireRule(rule, 0),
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
          key: `screen:${active.id}@${active.enteredAtUs}:${rule.id}`,
          fire: () => this.fireRule(rule, 0),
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
          fire: () => this.revealItem(screenId, elementId, index),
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
        fire: () => this.soundEnded(sound.key),
      });
    }
    for (const video of s.videos) {
      const duration = this.ctx.media.get(video.mediaId)?.durationUs;
      if (video.loop || duration === undefined) continue;
      out.push({
        atUs: video.startedAtUs + duration,
        priority: 4500,
        key: `video:${video.elementId}@${video.startedAtUs}`,
        fire: () => this.videoEnded(video.elementId),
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
    const blockedBySlate = inSlate(s.clock, s.centralUs, ctx.slateUs);

    switch (input.type) {
      case 'advance':
        return;
      case 'clock':
        return this.clockCommand(input.command);
      case 'restartTake':
        return this.restartTake();
      case 'variableOp':
        return this.remoteVariable(input.op);
      case 'message':
        return this.message(input.envelope);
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
      default:
        break;
    }
    if (blockedBySlate) return;

    switch (input.type) {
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
        if (resolved.element && NEUTRAL_ELEMENTS.has(resolved.element.type) && (input.gesture === 'tap' || input.gesture === 'click')) {
          if (resolved.element.type !== 'list') s.focus = resolved.element.id;
        }
        const matched = this.pointerEvent({ type: input.gesture } as RuleEvent, resolved);
        if (!matched && (input.gesture === 'tap' || input.gesture === 'click') && !(resolved.element && NEUTRAL_ELEMENTS.has(resolved.element.type))) {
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
      default:
        return;
    }
  }

  private clockCommand(command: Extract<EngineInput, { type: 'clock' }>['command']): void {
    const s = this.s;
    if (command.kind === 'start') s.clock = startClock(s.clock, command.atCentralUs, this.ctx.slateUs);
    else if (command.kind === 'pause') s.clock = pauseClock(s.clock, command.atCentralUs);
    else this.restartTake();
    // Starting in the future: nothing to process until then.
    this.advance(s.centralUs);
  }

  private restartTake(): void {
    const s = this.s;
    const fresh = createDeviceState(this.ctx, { takeId: s.takeId, mode: s.mode, autoStart: s.autoStart, centralUs: s.centralUs });
    const stopped = s.sounds.map((x) => x.key);
    if (stopped.length) this.effects.push({ type: 'stopSound', keys: stopped });
    for (const v of s.videos) this.effects.push({ type: 'stopVideo', elementId: v.elementId });
    if (s.notification) this.effects.push({ type: 'hideNotification' });
    // Counters survive the restart: other devices and the runtime already know
    // the old sequence numbers and would take new ones as repeats.
    const counters = { varSeq: s.varSeq, messageSeq: s.messageSeq, soundSeq: s.soundSeq };
    Object.assign(s, fresh, counters);
    this.queue = [];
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
    if (focus && focus.screen.id === top.id && (focus.element.type === 'field' || focus.element.type === 'conversation')) {
      const script = this.scriptOf(focus.screen.id, focus.element);
      const total = scriptSteps(script, this.ctx.device.simulation.scriptedTyping, this.ctx.locale).length;
      const st = this.screenState(focus.screen.id);
      const typed = st.typed[focus.element.id] ?? 0;
      if (input.key === 'Backspace') {
        st.typed[focus.element.id] = Math.max(0, typed - 1);
        return;
      }
      if (input.key === 'Enter') {
        if (total > 0 && typed >= total) this.textSent(focus.screen, focus.element);
        return;
      }
      if (isTypingKey(input.key, input.ctrl, input.meta)) {
        st.typed[focus.element.id] = Math.min(total, typed + 1);
        return;
      }
    }
    const screen = this.ctx.screens.get(top.id);
    if (!screen) return;
    const combo = { key: input.key, ctrl: input.ctrl, alt: input.alt, shift: input.shift, meta: input.meta };
    this.dispatch({ kind: 'rule', event: { type: 'key', combo }, levels: [{ rules: screen.rules }, { rules: this.ctx.participant.rules }], depth: 0 });
    this.drain();
  }

  private textSent(screen: Screen, element: Element): void {
    if (element.type === 'conversation') {
      const conv = this.conversation(screen.id, element.id);
      const next = element.items[conv.revealed];
      if (next && next.from === 'actor' && next.arrival.after === 'textSent') {
        this.screenState(screen.id).typed[element.id] = 0;
        conv.pending = null;
        this.revealItem(screen.id, element.id, conv.revealed);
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
    if (!matched) this.goBack();
    this.drain();
  }

  private remoteVariable(op: VarOp): void {
    if (op.deviceId === this.s.deviceId || isSystemVariable(op.variableId)) return;
    const def = this.ctx.variables.get(op.variableId);
    if (!def) return;
    if (op.kind === 'set' && !validValue(def, op.value)) return this.note('variableTypeMismatch', { variableId: op.variableId });
    const result = applyOp(this.s.vars, op);
    this.s.vars = result.store;
    // Fires once, and only if the final value changed after reconciling.
    if (result.changed) this.broadcast({ type: 'variableChanged', variableId: op.variableId });
  }

  private message(envelope: Extract<EngineInput, { type: 'message' }>['envelope']): void {
    if (envelope.to !== this.s.deviceId) return;
    const delay = this.s.centralUs - envelope.sentAtUs;
    if (delay > this.ctx.maxMessageDelayUs) {
      return this.note('messageDropped', { messageId: envelope.messageId, delayUs: delay });
    }
    if (!this.s.receivedMessages.includes(envelope.messageId)) this.s.receivedMessages.push(envelope.messageId);
    for (const [screenId, st] of Object.entries(this.s.screenStates)) {
      for (const elementId of Object.keys(st.conversations)) this.scheduleNext(screenId, elementId);
    }
    this.broadcast({ type: 'messageReceived', messageId: envelope.messageId });
  }

  /** Events not tied to a touch reach the popup, the screen below it and the device. */
  private broadcast(event: RuleEvent): void {
    this.queue.push({ kind: 'rule', event, levels: this.broadcastLevels(), depth: 0 });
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
      const screen = this.ctx.screens.get(ev.screenId);
      if (!screen) return false;
      return this.runLevels({ type: 'screenShown' }, [{ rules: screen.rules }, { rules: this.ctx.participant.rules }], ev.depth);
    }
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
        this.goBack();
        return true;
      case 'closePopup':
        this.closePopup();
        return true;
      case 'setVariable':
      case 'incrementVariable': {
        const def = ctx.variables.get(action.variableId);
        if (!def) return this.broken('variable', action.variableId);
        const value = action.type === 'setVariable' ? action.value : action.by;
        if (action.type === 'setVariable' ? !validValue(def, value) : def.type !== 'number') {
          this.note('variableTypeMismatch', { variableId: action.variableId });
          return false;
        }
        const op: VarOp = {
          variableId: action.variableId,
          deviceId: s.deviceId,
          atUs: this.centralOf(this.at),
          seq: ++s.varSeq,
          kind: action.type === 'setVariable' ? 'set' : 'increment',
          value,
        };
        const result = applyOp(s.vars, op);
        s.vars = result.store;
        if (!isSystemVariable(op.variableId)) this.effects.push({ type: 'broadcastVariable', op });
        if (result.changed) {
          this.enqueue({ kind: 'rule', event: { type: 'variableChanged', variableId: op.variableId }, levels: this.broadcastLevels(), depth: depth + 1 });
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
          envelope: { messageId: def.id, from: s.deviceId, to: def.to, sentAtUs: this.centralOf(this.at), seq: ++s.messageSeq },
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
        if (onScreen) this.startVideo(found.screen.id, found.element);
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
    s.history.push(s.screen.id);
    s.screen = { id: screen.id, enteredAtUs: this.at };
    this.effects.push({ type: 'navigate', from, to: screen.id, overlay: false, transition: t, atUs: this.at });
    this.enter(s.screen, depth);
  }

  private goBack(): void {
    const s = this.s;
    if (s.popup) return this.closePopup();
    const previous = s.history.pop();
    if (previous === undefined) return;
    const screen = this.ctx.screens.get(previous);
    if (!screen) return;
    const from = s.screen.id;
    this.leave(s.screen);
    s.screen = { id: screen.id, enteredAtUs: this.at };
    this.effects.push({ type: 'navigate', from, to: screen.id, overlay: false, transition: 'system', atUs: this.at });
    this.enter(s.screen, 0);
  }

  /** Closing a popup does not repeat "screen shown" for the screen below. */
  private closePopup(): void {
    const s = this.s;
    if (!s.popup) return;
    this.leave(s.popup);
    this.effects.push({ type: 'closePopup', screenId: s.popup.id, atUs: this.at });
    s.popup = null;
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
    for (const element of screen.elements) {
      if (element.type === 'video' && element.autoplay) this.startVideo(screen.id, element);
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

  private startVideo(screenId: string, element: Element): void {
    if (element.type !== 'video') return;
    const s = this.s;
    s.videos = s.videos.filter((v) => v.elementId !== element.id);
    s.videos.push({ elementId: element.id, screenId, mediaId: element.mediaId, startedAtUs: this.at, loop: element.loop });
    if (!element.loop && this.ctx.media.get(element.mediaId)?.durationUs === undefined) {
      this.note('mediaWithoutDuration', { mediaId: element.mediaId });
    }
    this.effects.push({ type: 'playVideo', elementId: element.id, mediaId: element.mediaId, offsetUs: 0, loop: element.loop });
  }

  private soundEnded(key: number): void {
    const sound = this.s.sounds.find((x) => x.key === key);
    if (!sound) return;
    this.s.sounds = this.s.sounds.filter((x) => x.key !== key);
    this.broadcast({ type: 'mediaEnded', mediaId: sound.mediaId });
  }

  private videoEnded(elementId: string): void {
    const video = this.s.videos.find((v) => v.elementId === elementId);
    if (!video) return;
    this.s.videos = this.s.videos.filter((v) => v.elementId !== elementId);
    this.broadcast({ type: 'mediaEnded', mediaId: video.mediaId });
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
    } else if (arrival.after === 'message' && this.s.receivedMessages.includes(arrival.messageId)) {
      const from = Math.max(this.at, conv.lastAtUs);
      conv.pending = { index, atUs: from + item.typingUs, typingFromUs: from };
    }
  }

  private revealItem(screenId: string, elementId: string, index: number): void {
    const conv = this.conversation(screenId, elementId);
    if (conv.revealed !== index) return;
    conv.revealed = index + 1;
    conv.lastAtUs = this.at;
    conv.pending = null;
    this.scheduleNext(screenId, elementId);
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

export function sameEvent(rule: RuleEvent, event: RuleEvent): boolean {
  if (rule.type !== event.type) return false;
  switch (rule.type) {
    case 'swipe':
    case 'wheel':
      return rule.direction === (event as typeof rule).direction;
    case 'key': {
      const e = (event as typeof rule).combo;
      const r = rule.combo;
      return r.key.toLowerCase() === e.key.toLowerCase() && r.ctrl === e.ctrl && r.alt === e.alt && r.shift === e.shift && r.meta === e.meta;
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
