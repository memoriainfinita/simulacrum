// SPDX-License-Identifier: GPL-3.0-or-later
// The clean video of one device in one attempt (board T). The log is replayed
// frame by frame from the scene's 00:00 (core replayFrames); each frame is
// drawn by the device's own stage, without the shooting layers, into a canvas
// with HTML-in-Canvas (drawElementImage) and encoded with Mediabunny. The
// sound is mixed at the end from what played. The file is written to this
// browser's private storage while it is made, then handed for download.
import { signal } from '@preact/signals';
import {
  audioSample,
  audioSegments,
  createContext,
  exportSpan,
  frameCount,
  frameView,
  initialState,
  optionsOf,
  type AudioSample,
  type Effect,
  type EngineContext,
  type InputLog,
  type Project,
  replayFrames,
} from '@simulacrum/core';
import {
  AudioBufferSource,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSource,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  WebMOutputFormat,
  type AudioCodec,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import type { Frame, Transition } from '../actor/host.ts';
import { initialShoot } from '../actor/shoot.tsx';
import type { StageSource } from '../actor/stage.tsx';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { mixAudio } from './audioMix.ts';
import { registerProres } from './prores.ts';

export type VideoFormat = 'h264' | 'vp9' | 'av1' | 'prores';
export type AudioChoice = 'none' | 'aac' | 'opus' | 'pcm';

/** The audio each container takes: WebM has no AAC, ProRes goes with PCM. */
export const AUDIO_FOR: Record<VideoFormat, AudioChoice[]> = {
  h264: ['none', 'aac', 'opus'],
  vp9: ['none', 'opus'],
  av1: ['none', 'opus'],
  prores: ['none', 'pcm'],
};

const VIDEO_CODEC: Record<VideoFormat, VideoCodec> = { h264: 'avc', vp9: 'vp9', av1: 'av1', prores: 'prores' };
const AUDIO_CODEC: Record<Exclude<AudioChoice, 'none'>, AudioCodec> = { aac: 'aac', opus: 'opus', pcm: 'pcm-s16' };
export const EXTENSION: Record<VideoFormat, string> = { h264: 'mp4', vp9: 'webm', av1: 'webm', prores: 'mov' };

export { canDrawElements } from './drawable.ts';

/** Whether this browser encodes the format at that size (ProRes always: it is ffmpeg's). */
export async function canEncode(format: VideoFormat, width: number, height: number, audio: AudioChoice): Promise<boolean> {
  if (format !== 'prores' && !(await canEncodeVideo(VIDEO_CODEC[format], { width, height, bitrate: QUALITY_HIGH }).catch(() => false))) return false;
  if (audio !== 'none' && !(await canEncodeAudio(AUDIO_CODEC[audio], { numberOfChannels: 2, sampleRate: 48_000 }).catch(() => false))) return false;
  return true;
}

/** What the stage draws from while exporting: one frame at a time, no sounds, the frame's clock for the flash. */
export class FrameSource implements StageSource {
  readonly frame = signal<Frame | null>(null);
  readonly transition = signal<Transition | null>(null);
  readonly flash = signal<{ x: number; y: number; atMs: number } | null>(null);
  readonly shoot = signal(initialShoot({}));
  readonly slateNow = signal(false);
  readonly sounds = { muted: true };
  private centralUs = 0;

  constructor(readonly ctx: EngineContext) {}

  raise(): void {}

  nowMs = (): number => this.centralUs / 1000;

  /** Before each export: nothing of the last one is left to be drawn. */
  begin(): void {
    this.transition.value = null;
    this.flash.value = null;
    this.frame.value = null;
  }

  show(state: Frame['state'], centralUs: number, effects: readonly Effect[]): void {
    this.centralUs = centralUs;
    for (const e of effects) {
      if (e.type === 'navigate') this.transition.value = { from: e.from, to: e.to, overlay: e.overlay, closing: false, transition: e.transition, atUs: e.atUs, run: state.run };
      else if (e.type === 'closePopup') this.transition.value = { from: e.screenId, to: state.screen.id, overlay: true, closing: true, transition: 'system', atUs: e.atUs, run: state.run };
      else if (e.type === 'touchFlash' || (e.type === 'undefinedTap' && e.response === 'flash')) this.flash.value = { x: e.x, y: e.y, atMs: centralUs / 1000 };
    }
    this.frame.value = { state, view: frameView(this.ctx, state, centralUs), centralUs };
  }
}

/** Media URLs asked for while drawing: a frame waits until they are known and loaded. */
export class TrackedFiles implements MediaFiles {
  readonly pending = new Set<Promise<unknown>>();
  constructor(private readonly files: MediaFiles) {}
  url(path: string): Promise<string | null> {
    const p = this.files.url(path);
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
    return p;
  }
}

export interface ExportJob {
  project: Project;
  sceneId: string;
  deviceId: string;
  log: InputLog;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  format: VideoFormat;
  audio: AudioChoice;
  files: MediaFiles;
}

export interface ExportStage {
  /** The canvas with content="drawable", sized to the output. */
  canvas: HTMLCanvasElement;
  /** Its drawable child, where the stage is drawn. */
  element: HTMLElement;
  source: FrameSource;
  files: TrackedFiles;
  seeks: Set<Promise<void>>;
}

export interface ExportProgress {
  frame: number;
  frames: number;
  /** Seconds left, from the pace so far. */
  leftS: number | null;
  paused: boolean;
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** Until the page is visible again: a hidden tab does not paint. */
function whileHidden(onPause: (paused: boolean) => void): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  onPause(true);
  return new Promise((resolve) => {
    const on = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', on);
      onPause(false);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
}

const cancelledError = () => new DOMException('cancelled', 'AbortError');

/**
 * Waits until what the frame shows is there: rendering, media URLs, pictures,
 * the videos' frames and the fonts. Cancelling ends it, whatever it waits for.
 */
async function settle(stage: ExportStage, abort: AbortSignal): Promise<void> {
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(cancelledError());
    abort.addEventListener('abort', stop, { once: true });
  });
  // Rejected with nobody waiting, once the frame is there: not an error.
  aborted.catch(() => {});
  try {
    await Promise.race([settled(stage), aborted]);
    if (abort.aborted) throw cancelledError();
  } finally {
    abort.removeEventListener('abort', stop);
  }
}

async function settled(stage: ExportStage): Promise<void> {
  for (let round = 0; round < 50; round++) {
    await nextFrame();
    const waits: Promise<unknown>[] = [...stage.seeks, ...stage.files.pending];
    stage.seeks.clear();
    for (const img of stage.element.querySelectorAll('img')) if (!img.complete) waits.push(img.decode().catch(() => {}));
    if (waits.length === 0) break;
    await Promise.allSettled(waits);
  }
  await document.fonts.ready;
}

/** One paint of the canvas's content, then the element drawn into it. */
function paint(stage: ExportStage): Promise<void> {
  return new Promise((resolve) => {
    stage.canvas.addEventListener(
      'paint',
      () => {
        const g = stage.canvas.getContext('2d')!;
        g.clearRect(0, 0, stage.canvas.width, stage.canvas.height);
        (g as CanvasRenderingContext2D & { drawElementImage(el: Element, x: number, y: number): void }).drawElementImage(stage.element, 0, 0);
        resolve();
      },
      { once: true },
    );
    (stage.canvas as HTMLCanvasElement & { requestPaint(): void }).requestPaint();
  });
}

/** A private file for the video while it is made: what is written does not stay in memory. */
async function exportFile(name: string): Promise<{ writable: FileSystemWritableFileStream; read: () => Promise<File>; remove: () => Promise<void> }> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('exports', { create: true });
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  return { writable, read: () => handle.getFile(), remove: () => dir.removeEntry(name).catch(() => {}) };
}

/**
 * The browser refused to keep the video in the private storage (a private
 * window, whose storage is small and short-lived, or no space left).
 */
export class VideoNotSavedError extends Error {
  constructor(cause: unknown) {
    super('the browser did not keep the video', { cause });
    this.name = 'VideoNotSavedError';
  }
}

const notSaved = (e: unknown): never => {
  throw e instanceof DOMException && e.name === 'AbortError' ? e : new VideoNotSavedError(e);
};

/** Whether an export failed because the video could not be saved, however the muxer passed the error on. */
export function isNotSaved(e: unknown): boolean {
  for (let x = e, depth = 0; x instanceof Error && depth < 8; x = x.cause, depth++) if (x instanceof VideoNotSavedError) return true;
  return false;
}

/** Old exports left in the private storage (a closed tab): removed before a new one. */
export async function clearExports(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('exports', { recursive: true });
  } catch {
    // Nothing there.
  }
}

/**
 * Exports the video. `stage` is mounted by the view (the stage drawn by
 * Preact inside the canvas); `onProgress` is told after each frame. Returns
 * the file, kept in the private storage until the next export.
 */
export async function exportVideo(job: ExportJob, stage: ExportStage, onProgress: (p: ExportProgress) => void, abort: AbortSignal): Promise<File> {
  const ctx = createContext(job.project, job.sceneId, job.deviceId, optionsOf(job.log.header));
  const span = exportSpan(ctx, job.log);
  if (!span) throw new Error('no start');
  const frames = frameCount(span, job.fps);
  if (job.format === 'prores') registerProres();

  await clearExports();
  const file = await exportFile(`video.${EXTENSION[job.format]}`).catch(notSaved);
  const writable = new WritableStream<StreamTargetChunk>({
    write: (chunk) => file.writable.write({ type: 'write', position: chunk.position, data: chunk.data }).catch(notSaved),
    close: () => file.writable.close().catch(notSaved),
    abort: () => file.writable.abort(),
  });
  const format = job.format === 'h264' ? new Mp4OutputFormat({ fastStart: false }) : job.format === 'prores' ? new MovOutputFormat({ fastStart: false }) : new WebMOutputFormat();
  const output = new Output({ format, target: new StreamTarget(writable, { chunked: true }) });
  const video = new CanvasSource(stage.canvas, { codec: VIDEO_CODEC[job.format], bitrate: QUALITY_HIGH, keyFrameInterval: 1 });
  output.addVideoTrack(video, { frameRate: job.fps });
  const audio = job.audio === 'none' ? null : new AudioBufferSource({ codec: AUDIO_CODEC[job.audio], bitrate: QUALITY_HIGH });
  if (audio) output.addAudioTrack(audio);
  await output.start();

  const samples: AudioSample[] = [];
  stage.source.begin();
  const started = performance.now();
  let pausedMs = 0;
  try {
    for (const f of replayFrames(ctx, initialState(ctx, job.log.header), job.log.inputs, span.zeroCentralUs, job.fps, frames)) {
      if (abort.aborted) throw cancelledError();
      const hiddenAt = performance.now();
      await whileHidden((paused) => onProgress({ frame: f.frame, frames, leftS: null, paused }));
      pausedMs += performance.now() - hiddenAt;
      stage.source.show(f.state, f.centralUs, f.effects);
      await settle(stage, abort);
      await paint(stage);
      await video.add(f.frame / job.fps, 1 / job.fps);
      samples.push(audioSample(f.state, f.centralUs, span.zeroCentralUs));
      const done = f.frame + 1;
      const perFrame = (performance.now() - started - pausedMs) / done;
      onProgress({ frame: done, frames, leftS: done >= 5 ? ((frames - done) * perFrame) / 1000 : null, paused: false });
    }
    video.close();
    if (audio) {
      const durationUs = Math.round((frames * 1e6) / job.fps);
      const mixed = await mixAudio(audioSegments(samples, durationUs), durationUs, ctx, job.files);
      // A track with no sound at all: silence of the video's length, so the file has the track it was asked for.
      await audio.add(mixed ?? new AudioBuffer({ numberOfChannels: 2, length: Math.ceil((durationUs / 1e6) * 48_000), sampleRate: 48_000 }));
      audio.close();
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    await file.remove();
    throw e;
  }
  return file.read();
}
