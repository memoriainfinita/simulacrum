// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's rehearsal (boards J and M2): one scene clock for every preview
// of the scene, started, stopped, restarted and moved to an instant together.
// The editor plays the central: the previews get the clock commands and each
// other's messages and variables through a bus in this page, as devices on set
// get them through the network. A preview starts either at an instant (a jump,
// paused there) or as a new attempt at the take from 00:00, recorded in an
// input log marked as made in the editor (the log's mode is 'preview'). A
// recorded attempt plays back in the previews from its logs, input by input
// at its instant, with no bus: what the devices sent each other is in the
// logs already.
import { batch, effect, signal, type ReadonlySignal } from '@preact/signals';
import {
  createContext,
  createDeviceState,
  firstStartUs,
  initialState,
  nextRun,
  optionsOf,
  parseLog,
  pauseClock,
  rebaseState,
  sceneTimeAt,
  seekScene,
  shiftLog,
  startClock,
  stoppedClock,
  type Clock,
  type DeviceState,
  type InputLog,
  type Project,
  type SceneClock,
  type Transport,
  type Wire,
} from '@simulacrum/core';
import { ActorHost } from '../actor/host.ts';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { listLogs, logStorage, noStorage, readStoredLog } from '../ports/storage.ts';
import { noTransport } from '../ports/transport.ts';
import { settings } from '../settings.ts';
import type { EditorStore } from './store.ts';

/** Messages between the previews of this page, as the central would carry them. */
export class LocalBus {
  private readonly handlers = new Map<string, (m: Wire) => void>();
  /**
   * Devices playing on real hardware: their previews neither send nor receive
   * here (the real device does, through the central), so nothing is doubled.
   */
  live: () => ReadonlySet<string> = () => new Set();
  /** What a preview sends, for the real devices. */
  out: (m: Wire, from: string) => void = () => {};

  /** From a real device, to the previews of the others. */
  inject(m: Wire, from: string): void {
    this.deliver(m, from);
  }

  /** The transport of one device: what it sends reaches every other device. */
  port(deviceId: string): Transport {
    return {
      send: (m) => {
        if (this.live().has(deviceId)) return;
        this.deliver(m, deviceId);
        this.out(m, deviceId);
      },
      onReceive: (handler) => {
        this.handlers.set(deviceId, handler);
        return () => {
          if (this.handlers.get(deviceId) === handler) this.handlers.delete(deviceId);
        };
      },
    };
  }

  /** From the editor (the clock commands): to every device. */
  broadcast(m: Wire): void {
    this.deliver(m, null);
  }

  private deliver(m: Wire, from: string | null): void {
    // To the devices there when it is sent, after the step that sent it, as it would arrive over the network.
    const live = this.live();
    const to = [...this.handlers].filter(([id]) => id !== from && !live.has(id)).map(([, handler]) => handler);
    queueMicrotask(() => {
      for (const handler of to) handler(m);
    });
  }
}

export interface RehearsalOptions {
  store: EditorStore;
  files: MediaFiles;
  fps: ReadonlySignal<number>;
  clock: Clock;
}

/** Where the scene stands, for the real devices (the `take` message). */
export interface TakePoint {
  sceneId: string;
  takeId: string | null;
  run: number;
  clock: SceneClock;
}

/**
 * What the operator did to the clock, for the real devices: a new point
 * (Reiniciar, a jump, a new attempt) or a start or pause from where they are.
 * Rebuilding the previews after an edit is not one: the devices carry on.
 */
export type NetEvent = { kind: 'take'; point: TakePoint } | { kind: 'clock'; command: { kind: 'start' | 'pause'; atCentralUs: number } };

/** The attempt being recorded: from 00:00 of the take until a jump, an edit or a restart. */
export interface Attempt {
  takeId: string;
  run: number;
}

export class Rehearsal {
  /** The running preview of each device of the scene. */
  readonly hosts = signal<ReadonlyMap<string, ActorHost>>(new Map());
  /** The editor's copy of the scene clock, on the previews' central time. */
  readonly clock = signal<SceneClock>(stoppedClock());
  /** Active take of each scene: the one the clock plays and Reiniciar starts again. */
  readonly activeTakes = signal<Readonly<Record<string, string | null>>>({});
  readonly attempt = signal<Attempt | null>(null);
  /** Each recorded attempt that ends raises it: the take's list reads the logs again. */
  readonly recorded = signal(0);
  /** The recorded attempt playing back in the previews. */
  readonly replaying = signal<Attempt | null>(null);
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  readonly bus = new LocalBus();
  /** The run of the attempt the devices are in: the last one begun. */
  private run = 0;
  /** Devices that played on real hardware in this attempt: the attempt's log of each is theirs, not their preview's. */
  private silenced = new Set<string>();
  private readonly listeners = new Set<(e: NetEvent) => void>();
  /**
   * At 00:00 since the last restart or jump there: Iniciar begins a new attempt.
   * The previews take no input meanwhile (design of 2026-12-23): Iniciar would
   * build them again at the take's start, and what was touched would be lost.
   */
  readonly atStart = signal(true);
  private get pristine(): boolean {
    return this.atStart.peek();
  }
  private set pristine(value: boolean) {
    this.atStart.value = value;
  }
  private generation = 0;
  /** The project the previews were last built from: a later notice of an older change has nothing to redo. */
  private builtFrom: Project | null = null;
  private sceneId: string;

  constructor(private readonly options: RehearsalOptions) {
    this.sceneId = options.store.scene.peek().id;
    // After an edit, the previews go on from the same instant with the flow as it is now.
    let version = options.store.previewVersion.peek();
    let fps = options.fps.peek();
    effect(() => {
      const v = options.store.previewVersion.value;
      const scene = options.store.scene.value;
      const f = options.fps.value;
      if (scene.id !== this.sceneId) {
        this.sceneId = scene.id;
        version = v;
        this.restart();
        return;
      }
      if (v === version && f === fps) return;
      const sameFps = f === fps;
      version = v;
      fps = f;
      // Built after that change already (Iniciar, Reiniciar, a jump): an attempt just begun goes on.
      if (sameFps && this.builtFrom === options.store.project.peek()) return;
      this.jumpTo(this.sceneNow(), this.clock.peek().running);
    });
    this.restart();
  }

  /** The take the scene plays: the one chosen, while it exists; else the first; null without takes. */
  takeId(project: Project = this.options.store.project.peek(), sceneId: string = this.sceneId): string | null {
    const scene = project.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const chosen = this.activeTakes.peek()[sceneId];
    if (chosen && scene.takes.some((t) => t.id === chosen)) return chosen;
    return scene.takes[0]?.id ?? null;
  }

  /** Clock actions for the real devices. */
  onNet(fn: (e: NetEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Where the scene stands now: for a device that enters it. */
  point(): TakePoint {
    return { sceneId: this.sceneId, takeId: this.takeId(), run: this.run, clock: this.clock.peek() };
  }

  private emit(e: NetEvent): void {
    for (const fn of this.listeners) fn(e);
  }

  /** Scene time now, as the previews have it. */
  sceneNow(): number {
    return Math.max(0, sceneTimeAt(this.clock.peek(), this.options.clock.monotonic()));
  }

  setTake(takeId: string): void {
    this.activeTakes.value = { ...this.activeTakes.peek(), [this.sceneId]: takeId };
    this.restart();
  }

  /** Iniciar. From 00:00 after a restart it begins a new attempt, recorded when the scene says so. */
  async start(): Promise<void> {
    if (this.clock.peek().running) return;
    const project = this.options.store.project.peek();
    const scene = project.scenes.find((s) => s.id === this.sceneId);
    const takeId = this.takeId(project);
    const fresh = this.pristine;
    // A tab that only shows the project (another one edits it) records nothing: both would write the same attempt.
    if (this.pristine && scene && takeId !== null && scene.recordInputs && !this.options.store.readOnly.peek()) {
      // The runs of the real devices' logs count too: they are stored here as they arrive.
      const runs = await listLogs(project.id, takeId).catch(() => []);
      const run = nextRun(runs.map((l) => l.run));
      this.run = run;
      this.silenced = new Set(this.bus.live());
      const now = this.options.clock.monotonic();
      const states: Record<string, DeviceState> = {};
      for (const p of scene.participants) {
        states[p.deviceId] = createDeviceState(createContext(project, scene.id, p.deviceId), { centralUs: now, takeId, autoStart: false, mode: 'preview', run });
      }
      await this.build(project, states, { attempt: { takeId, run } });
    }
    this.pristine = false;
    // A new attempt: the real devices go to 00:00 of it first.
    if (fresh) this.emit({ kind: 'take', point: this.point() });
    const at = this.options.clock.monotonic();
    const preRoll = scene?.slate.enabled ? scene.slate.durationUs : 0;
    this.clock.value = startClock(this.clock.peek(), at, preRoll);
    this.bus.broadcast({ type: 'clock', command: { kind: 'start', atCentralUs: at } });
    this.emit({ kind: 'clock', command: { kind: 'start', atCentralUs: at } });
  }

  /** Parar: every preview pauses at the same instant; Iniciar goes on from there. Playing back, it stays where it is. */
  pause(): void {
    if (!this.clock.peek().running) return;
    if (this.replaying.peek()) {
      this.jumpTo(this.sceneNow());
      return;
    }
    const at = this.options.clock.monotonic();
    this.clock.value = pauseClock(this.clock.peek(), at);
    this.bus.broadcast({ type: 'clock', command: { kind: 'pause', atCentralUs: at } });
    this.emit({ kind: 'clock', command: { kind: 'pause', atCentralUs: at } });
  }

  /** Reiniciar: back to 00:00 of the take, paused, showing where it starts. */
  restart(): void {
    this.pristine = true;
    this.jumpTo(0, false, true);
    this.emit({ kind: 'take', point: this.point() });
  }

  /**
   * Saltar a: every preview at that instant, by the time signals alone (the
   * actor's inputs are not replayed). A recorded attempt ends here. The real
   * devices go there too, each by its own signals.
   */
  jump(sceneUs: number, play = false): void {
    this.jumpTo(sceneUs, play, false, true);
    this.emit({ kind: 'take', point: this.point() });
  }

  /** A device plays on real hardware: its preview records nothing more of this attempt. */
  silence(deviceId: string): void {
    this.silenced.add(deviceId);
  }

  /**
   * A real device left the simulation: its preview, which stood still meanwhile,
   * goes to where the scene is now and follows the clock again, by its own signals.
   */
  resync(deviceId: string): void {
    const host = this.hosts.peek().get(deviceId);
    if (!host || this.replaying.peek()) return;
    const project = this.options.store.project.peek();
    const scene = project.scenes.find((s) => s.id === this.sceneId);
    if (!scene) return;
    const now = this.options.clock.monotonic();
    const c = this.clock.peek();
    const sceneUs = c.running ? sceneTimeAt(c, now) : c.baseUs;
    const seeked = seekScene(project, scene.id, this.takeId(project), Math.max(0, sceneUs))[deviceId];
    if (!seeked) return;
    host.replace({ ...rebaseState(seeked.state, now), run: this.run, mode: 'preview' });
    if (c.running) host.input({ type: 'clock', command: { kind: 'start', atCentralUs: sceneUs > 0 ? now : c.anchorUs - host.ctx.preRollUs } });
  }

  /** The previews again from where they are (media that load now): the real devices carry on. */
  refresh(): void {
    this.jumpTo(this.sceneNow(), this.clock.peek().running, true);
  }

  /**
   * Taking over from a central that went (board AV): the scene where it
   * stood, on this page's clock, told to no one (the devices are there
   * already). The attempt under way is not recorded here.
   */
  async adopt(p: TakePoint): Promise<void> {
    if (p.sceneId !== this.sceneId) return;
    if (p.takeId !== null) this.activeTakes.value = { ...this.activeTakes.peek(), [p.sceneId]: p.takeId };
    this.run = p.run;
    const sceneUs = p.clock.running ? Math.max(0, sceneTimeAt(p.clock, this.options.clock.monotonic())) : p.clock.baseUs;
    const at = await this.jumpTo(sceneUs, false, false);
    if (at === null || !p.clock.running) return;
    // From the instant the previews were built at, so they are where the devices are.
    this.pristine = false;
    this.clock.value = { running: true, baseUs: Math.max(0, Math.round(sceneUs)), anchorUs: at };
    this.bus.broadcast({ type: 'clock', command: { kind: 'start', atCentralUs: at } });
  }

  /** The instant the previews were built at, or null when a later call replaced them. */
  private jumpTo(sceneUs: number, play = false, keepPristine = false, net = false): Promise<number | null> {
    // Paused at 00:00 the previews are as the take starts, whatever brought them there (an edit, a new take).
    this.pristine = keepPristine || (sceneUs <= 0 && !play);
    const project = this.options.store.project.peek();
    const scene = project.scenes.find((s) => s.id === this.sceneId);
    if (!scene) return Promise.resolve(null);
    const target = Math.max(0, Math.round(sceneUs));
    const now = this.options.clock.monotonic();
    const seeked = seekScene(project, scene.id, this.takeId(project), target);
    const states: Record<string, DeviceState> = {};
    // The run of the last attempt, as the real devices are told (point): their messages and variables belong to it.
    for (const [id, r] of Object.entries(seeked)) states[id] = { ...rebaseState(r.state, now), run: this.run };
    this.clock.value = { running: false, baseUs: target, anchorUs: now };
    return this.build(project, states, { attempt: null }).then((built) => {
      if (!built) return null;
      if (!play) return now;
      const at = this.options.clock.monotonic();
      this.clock.value = startClock(this.clock.peek(), at, 0);
      this.bus.broadcast({ type: 'clock', command: { kind: 'start', atCentralUs: at } });
      if (net) this.emit({ kind: 'clock', command: { kind: 'start', atCentralUs: at } });
      return now;
    });
  }

  /**
   * "Reproducir la toma": the attempt's logs, one per device, play back in the
   * previews from 00:00 of the take, each input at its instant. Devices
   * without a log in it start the take and follow their flow. False when the
   * logs cannot be read.
   */
  async replay(takeId: string, run: number): Promise<boolean> {
    const project = this.options.store.project.peek();
    const scene = project.scenes.find((s) => s.id === this.sceneId);
    if (!scene) return false;
    const logs = new Map<string, InputLog>();
    for (const p of scene.participants) {
      const text = await readStoredLog(project.id, takeId, run, p.deviceId).catch(() => null);
      if (text === null) continue;
      const parsed = parseLog(text);
      if (parsed.status === 'ok') logs.set(p.deviceId, parsed.log);
    }
    const starts = [...logs.values()].map(firstStartUs).filter((x): x is number => x !== null);
    if (starts.length === 0) return false;
    // The first Iniciar of the attempt lands a moment from now, so every preview is there before it.
    const delta = this.options.clock.monotonic() + 300_000 - Math.min(...starts);
    const states: Record<string, DeviceState> = {};
    const shifted = new Map<string, InputLog>();
    for (const p of scene.participants) {
      const ctx = createContext(project, scene.id, p.deviceId);
      const log = logs.get(p.deviceId);
      if (log) {
        const moved = shiftLog(log, delta);
        shifted.set(p.deviceId, moved);
        states[p.deviceId] = initialState(ctx, moved.header);
      } else {
        states[p.deviceId] = createDeviceState(ctx, { centralUs: this.options.clock.monotonic(), takeId, autoStart: false, mode: 'preview', run });
      }
    }
    this.pristine = false;
    this.clock.value = stoppedClock();
    const built = await this.build(project, states, { attempt: null, replay: { takeId, run }, lateUs: new Map([...logs].map(([id, log]) => [id, optionsOf(log.header).maxMessageDelayUs!])) });
    if (!built) return false;
    const hosts = this.hosts.peek();
    const lead = [...shifted.keys()][0];
    for (const [deviceId, log] of shifted) {
      const host = hosts.get(deviceId);
      if (!host) continue;
      for (const input of log.inputs) {
        const timer = setTimeout(
          () => {
            this.timers.delete(timer);
            host.inject(input);
            if (input.type === 'clock' && deviceId === lead) this.clock.value = host.state.clock;
          },
          Math.max(0, (input.centralUs - this.options.clock.monotonic()) / 1000),
        );
        this.timers.add(timer);
      }
    }
    // A device without a log still starts with the others.
    const first = Math.min(...starts) + delta;
    for (const [deviceId, host] of hosts) {
      if (shifted.has(deviceId)) continue;
      const timer = setTimeout(() => host.inject({ type: 'clock', command: { kind: 'start', atCentralUs: first }, centralUs: first }), Math.max(0, (first - this.options.clock.monotonic()) / 1000));
      this.timers.add(timer);
    }
    return true;
  }

  /** Replaces the previews; false when a later call replaced them first. */
  private async build(project: Project, states: Record<string, DeviceState>, how: { attempt: Attempt | null; replay?: Attempt; lateUs?: ReadonlyMap<string, number> }): Promise<boolean> {
    const { attempt } = how;
    const lateUs = settings.peek().lateDropMs * 1000;
    const generation = ++this.generation;
    this.builtFrom = project;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    const old = this.hosts.peek();
    const wasRecording = this.attempt.peek() !== null;
    if (wasRecording) this.endAttempt(old);
    const created = await Promise.all(
      Object.entries(states).map(([deviceId, state]) =>
        ActorHost.start({
          project,
          sceneId: state.sceneId,
          deviceId,
          takeId: state.takeId,
          autoStart: false,
          mode: 'preview',
          clock: this.options.clock,
          transport: how.replay ? noTransport : this.bus.port(deviceId),
          // A device playing on real hardware records there; its preview here does not.
          storage: attempt ? { ...logStorage, appendLog: (...a) => (this.bus.live().has(deviceId) || this.silenced.has(deviceId) ? Promise.resolve() : logStorage.appendLog(...a)) } : noStorage,
          noSnapshot: true,
          files: this.options.files,
          fps: this.options.fps.peek(),
          state,
          // Playing back, as the attempt was recorded.
          lateUs: how.lateUs?.get(deviceId) ?? lateUs,
        }).then((h) => {
          h.sounds.muted = true;
          // Drawn only while its tile is on screen.
          h.setDrawing(false);
          return [deviceId, h] as const;
        }),
      ),
    );
    if (generation !== this.generation) {
      for (const [, h] of created) void h.stop();
      return false;
    }
    // The operator's live orders (temperature, tracking) outlast a rebuild after an edit, in the same scene.
    for (const [deviceId, h] of created) {
      const before = old.get(deviceId);
      if (before && before.state.sceneId === h.state.sceneId) h.setShoot(before.shoot.peek());
    }
    batch(() => {
      this.hosts.value = new Map(created);
      this.attempt.value = attempt;
      this.replaying.value = how.replay ?? null;
    });
    // The old previews write what their log still holds, then the takes list reads it.
    const flushed = Promise.all([...old.values()].map((h) => h.stop()));
    if (wasRecording) void flushed.then(() => this.recorded.value++);
    return true;
  }

  /** Writes what the recording previews still hold (leaving the page). */
  flush(): Promise<unknown> {
    return Promise.all([...this.hosts.peek().values()].map((h) => h.save()));
  }

  /**
   * An attempt ends (Reiniciar, a jump, another take, leaving): a Parar at
   * this instant goes into each log still running, so its replay stops where
   * the attempt did.
   */
  private endAttempt(hosts: ReadonlyMap<string, ActorHost>): void {
    const at = this.options.clock.monotonic();
    for (const h of hosts.values()) {
      if (h.state.clock.running) h.inject({ type: 'clock', command: { kind: 'pause', atCentralUs: at }, centralUs: at });
    }
  }

  /** Stops every preview (leaving the editor). */
  dispose(): Promise<unknown> {
    this.generation++;
    if (this.attempt.peek()) this.endAttempt(this.hosts.peek());
    return Promise.all([...this.hosts.peek().values()].map((h) => h.stop()));
  }
}
