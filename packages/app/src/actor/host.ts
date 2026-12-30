// SPDX-License-Identifier: GPL-3.0-or-later
// Host of one device: owns the DeviceRuntime, wakes it when the engine asks,
// draws one frame per animation frame from the state, keeps sounds in step
// with the state, and saves the log and the snapshot.
import { signal } from '@preact/signals';
import {
  createContext,
  createDeviceState,
  DeviceRuntime,
  frameView,
  mediaPositions,
  notice,
  sceneTimeAt,
  type Clock,
  type DeviceState,
  type Effect,
  type EngineContext,
  type EngineInput,
  type FrameView,
  type InputBody,
  type Notice,
  type Project,
  type Storage,
  type Transport,
} from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { SoundPlayer } from './sounds.ts';
import { initialShoot, type ShootState } from './shoot.tsx';

export interface Frame {
  state: DeviceState;
  view: FrameView;
  centralUs: number;
}

/** The last navigation, kept to draw its transition against the scene clock. */
export interface Transition {
  from: string;
  to: string;
  overlay: boolean;
  /** A popup closing: `from` is the popup going away. */
  closing: boolean;
  transition: Extract<Effect, { type: 'navigate' }>['transition'];
  /** Scene time it started. */
  atUs: number;
  /** The run it belongs to: another run's scene clock says nothing about it. */
  run: number;
}

export interface HostOptions {
  project: Project;
  sceneId: string;
  deviceId: string;
  takeId: string | null;
  /** Without operator the clock starts by itself (AH "arranque sin operador"). */
  autoStart: boolean;
  mode?: 'simulation' | 'preview';
  clock: Clock;
  transport: Transport;
  storage: Storage;
  files: MediaFiles;
  /** Resume from the saved snapshot if it is of this scene and device. */
  resume?: boolean;
  /** Frames drawn per second at most (the editor's previews); the screen's own rate when absent. */
  fps?: number;
  /** Start from this state instead of a new take (the editor's rehearsal: a jump, or an attempt with its run). */
  state?: DeviceState;
  /** Save no snapshot (the editor's previews: the snapshot belongs to the real device of this browser). */
  noSnapshot?: boolean;
  /** central = monotonic + offsetUs: a device linked to a central, from the ping-pong estimate. */
  offsetUs?: number;
  /**
   * A replica: draws the state another device reports (`adopt`) and never
   * steps the engine, sends or records (the central's preview of a real device).
   */
  replica?: boolean;
  /** How late a message may arrive and still count (Settings, or the log being replayed). */
  lateUs?: number;
}

const SAVE_EVERY_MS = 2000;

export class ActorHost {
  readonly ctx: EngineContext;
  readonly frame;
  readonly transition = signal<Transition | null>(null);
  readonly flash = signal<{ x: number; y: number; atMs: number } | null>(null);
  readonly notices = signal<Notice[]>([]);
  readonly sounds: SoundPlayer;
  private runtime!: DeviceRuntime;
  private ports!: ConstructorParameters<typeof DeviceRuntime>[2];
  private offsetUs = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private raf = 0;
  private saver: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private drawing = true;
  private lastDrawMs = -Infinity;
  /** Frames drawn so far: the tests read it to know drawing stopped. */
  draws = 0;

  private constructor(private readonly options: HostOptions) {
    this.ctx = createContext(options.project, options.sceneId, options.deviceId, options.lateUs === undefined ? {} : { maxMessageDelayUs: options.lateUs });
    this.sounds = new SoundPlayer(this.ctx.media, options.files);
    this.frame = signal<Frame | null>(null);
    // The editor's previews start clean: tracking and the correction are for the camera, turned on from the operator's panel.
    this.shoot = signal<ShootState>(options.mode === 'preview' || options.replica ? initialShoot({}) : initialShoot(this.ctx.device));
  }

  /** Tracking and image correction over the scene (K, AK): from the project, then the operator's live orders. */
  readonly shoot;

  static async start(options: HostOptions): Promise<ActorHost> {
    const host = new ActorHost(options);
    // What arrives (the clock, messages, variables) may bring the next wake closer: schedule again after it.
    const transport: Transport = {
      send: (m) => options.transport.send(m),
      onReceive: (handler) =>
        options.transport.onReceive((m) => {
          handler(m);
          host.schedule();
          if (host.drawing) host.draw();
        }),
    };
    const ports = { clock: options.clock, transport, storage: options.storage, output: { apply: (e: Effect) => host.apply(e) } };
    host.ports = ports;
    host.offsetUs = options.offsetUs ?? 0;
    const projectId = options.project.id;
    let runtime: DeviceRuntime | null = null;
    if (options.resume) {
      const snapshot = await options.storage.loadSnapshot();
      const s = snapshot?.state;
      if (snapshot && s && s.sceneId === options.sceneId && s.deviceId === options.deviceId) {
        runtime = DeviceRuntime.resume(host.ctx, snapshot, ports, projectId);
      }
    }
    if (!runtime && options.state) runtime = new DeviceRuntime(host.ctx, options.state, ports, { projectId, offsetUs: options.offsetUs ?? 0 });
    if (!runtime) {
      const centralUs = options.clock.monotonic();
      const state = createDeviceState(host.ctx, { centralUs, takeId: options.takeId, autoStart: options.autoStart, mode: options.mode ?? 'simulation' });
      runtime = new DeviceRuntime(host.ctx, state, ports, { projectId, offsetUs: options.offsetUs ?? 0 });
    }
    host.runtime = runtime;
    host.schedule();
    host.loop();
    if (!options.replica) host.saver = setInterval(() => void host.save(), SAVE_EVERY_MS);
    addEventListener('pagehide', host.onHide);
    document.addEventListener('visibilitychange', host.onHide);
    return host;
  }

  get state(): DeviceState {
    return this.runtime.state;
  }

  centralNow(): number {
    return this.runtime.centralNow();
  }

  input(body: InputBody): void {
    // A replica only shows: what is touched there belongs to the real device.
    if (this.options.replica) return;
    this.runtime.input(body);
    this.schedule();
    this.draw();
  }

  /** An input of a recorded log, with its own instant (the editor replaying an attempt). */
  inject(input: EngineInput): void {
    if (this.stopped) return;
    this.runtime.inject(input);
    this.schedule();
    if (this.drawing) this.draw();
  }

  /**
   * Writes the log and the snapshot, each on its own: one failing does not
   * keep the other from being saved. It never fails; a log that could not be
   * written is told once, and tried again next time.
   */
  async save(): Promise<void> {
    await this.writeLog(this.runtime);
    if (!this.options.noSnapshot) await this.runtime.saveSnapshot().catch(() => {});
  }

  private logFailed = false;

  private async writeLog(runtime: DeviceRuntime): Promise<void> {
    try {
      await runtime.flushLog();
      this.logFailed = false;
    } catch {
      if (!this.logFailed) this.raise(notice('logNotSaved'));
      this.logFailed = true;
    }
  }

  /** How late a message may arrive from now on: before the attempt it is for starts, since its log says so. */
  setLate(lateUs: number): void {
    this.ctx.maxMessageDelayUs = lateUs;
  }

  /** Stops it; what the log still holds is written first. */
  stop(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.saver) clearInterval(this.saver);
    clearTimeout(this.slateTimer);
    cancelAnimationFrame(this.raf);
    removeEventListener('pagehide', this.onHide);
    document.removeEventListener('visibilitychange', this.onHide);
    this.sounds.stopAll();
    this.runtime.dispose();
    return this.writeLog(this.runtime);
  }

  /** "Mostrar ahora" (AP): the slate shown once, for its length, the clock untouched. */
  readonly slateNow = signal(false);
  private slateTimer: ReturnType<typeof setTimeout> | undefined;

  showSlate(): void {
    if (!this.ctx.showsSlate || this.stopped) return;
    clearTimeout(this.slateTimer);
    this.slateNow.value = true;
    this.slateTimer = setTimeout(() => (this.slateNow.value = false), this.ctx.scene.slate.durationUs / 1000);
  }

  /** A live order of the operator over the scene (K, AK). */
  setShoot(patch: Partial<ShootState>): void {
    this.shoot.value = { ...this.shoot.peek(), ...patch };
  }

  /** A notice for this device's panel and for the operator's. */
  raise(notice: Notice): void {
    this.notices.value = [...this.notices.value.slice(-49), notice];
    this.options.transport.send({ type: 'notice', deviceId: this.options.deviceId, code: notice.code, params: notice.params });
  }

  private readonly onHide = () => {
    if (document.visibilityState === 'hidden') void this.save();
  };

  /** The central's time moved against this device's (a new ping-pong estimate). */
  setOffset(offsetUs: number): void {
    this.offsetUs = offsetUs;
    this.runtime.setOffset(offsetUs);
    this.schedule();
  }

  /**
   * Goes on from another state with the same ports (a device told where the
   * scene stands); what the log held is written first.
   */
  replace(state: DeviceState): void {
    if (this.stopped) return;
    const old = this.runtime;
    old.dispose();
    void this.writeLog(old);
    this.runtime = new DeviceRuntime(this.ctx, state, this.ports, { projectId: this.options.project.id, offsetUs: this.offsetUs });
    // Back to before it began, or in another run, the last transition has nothing to be drawn against.
    const t = this.transition.peek();
    if (t && (t.run !== state.run || t.atUs > sceneTimeAt(state.clock, this.runtime.centralNow()))) this.transition.value = null;
    this.schedule();
    if (this.drawing) this.draw();
  }

  /** A replica takes the state its device reports, and draws it. */
  adopt(state: DeviceState): void {
    if (this.stopped) return;
    this.runtime.dispose();
    this.runtime = new DeviceRuntime(this.ctx, state, { ...this.replicaPorts, clock: this.options.clock }, { projectId: this.options.project.id, offsetUs: 0 });
    if (this.drawing) this.draw();
  }

  private readonly replicaPorts = {
    transport: { send: () => {}, onReceive: () => () => {} },
    storage: { loadProject: async () => null, saveProject: async () => {}, appendLog: async () => {}, readLog: async () => null, saveSnapshot: async () => {}, loadSnapshot: async () => null },
    output: { apply: () => {} },
  };

  /** One timer for the next thing the engine scheduled; inputs reschedule it. */
  private schedule(): void {
    if (this.stopped || this.options.replica) return;
    if (this.timer) clearTimeout(this.timer);
    const at = this.runtime.nextWakeMonotonic();
    if (at === null) return;
    const delayMs = Math.max(0, (at - this.options.clock.monotonic()) / 1000);
    this.timer = setTimeout(() => {
      this.runtime.wake();
      this.schedule();
      // The state changed: draw now, without waiting for the next animation frame.
      if (this.drawing) this.draw();
    }, delayMs);
  }

  /**
   * Stops drawing, and the sounds drawing keeps in step, while nobody sees it
   * (a hidden preview); the engine keeps its time and wakes as before.
   */
  setDrawing(on: boolean): void {
    if (on === this.drawing || this.stopped) return;
    this.drawing = on;
    if (on) {
      this.loop();
    } else {
      cancelAnimationFrame(this.raf);
      this.sounds.stopAll();
    }
  }

  private loop = (now: number = performance.now()) => {
    if (this.stopped || !this.drawing) return;
    const fps = this.options.fps;
    // A few ms of slack so 30 fps on a 60 Hz screen takes every other frame, not every third.
    if (!fps || now - this.lastDrawMs >= 1000 / fps - 4) {
      this.lastDrawMs = now;
      this.draw();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(): void {
    this.draws++;
    const centralUs = this.runtime.centralNow();
    const state = this.runtime.state;
    const view = frameView(this.ctx, state, centralUs);
    const playing = state.clock.running && sceneTimeAt(state.clock, centralUs) >= 0;
    this.sounds.sync(mediaPositions(state, centralUs).sounds, playing);
    this.frame.value = { state, view, centralUs };
  }

  private apply(effect: Effect): void {
    switch (effect.type) {
      case 'navigate':
        this.transition.value = { from: effect.from, to: effect.to, overlay: effect.overlay, closing: false, transition: effect.transition, atUs: effect.atUs, run: this.runtime.state.run };
        break;
      case 'closePopup':
        this.transition.value = { from: effect.screenId, to: this.runtime.state.screen.id, overlay: true, closing: true, transition: 'system', atUs: effect.atUs, run: this.runtime.state.run };
        break;
      case 'undefinedTap':
        if (effect.response === 'flash') this.flash.value = { x: effect.x, y: effect.y, atMs: performance.now() };
        else navigator.vibrate?.(60);
        break;
      case 'touchFlash':
        this.flash.value = { x: effect.x, y: effect.y, atMs: performance.now() };
        break;
      case 'vibrate':
        navigator.vibrate?.(effect.patternUs.map((us) => Math.round(us / 1000)));
        break;
      case 'notice':
        this.raise(effect.notice);
        break;
      default:
        // Sounds, videos, theme, brightness and the notification are drawn from the state each frame.
        break;
    }
  }
}
