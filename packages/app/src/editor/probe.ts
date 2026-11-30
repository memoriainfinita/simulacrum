// SPDX-License-Identifier: GPL-3.0-or-later
// Decoding a file in this browser: whether it can be shown or played, and what
// the library keeps of it (size, duration, a frame, a waveform).
import type { MediaKind, Probe } from './mediaImport.ts';

const TIMEOUT_MS = 20_000;
const THUMB_PX = 320;
const PEAKS = 96;

/** Resolves on the first of `ok`, rejects on `error` or after the timeout. */
function once(target: EventTarget, ok: string[], fail = ['error']): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (f: () => void) => () => {
      clearTimeout(timer);
      for (const e of ok) target.removeEventListener(e, onOk);
      for (const e of fail) target.removeEventListener(e, onFail);
      f();
    };
    const onOk = done(resolve);
    const onFail = done(() => reject(new Error('decode')));
    const timer = setTimeout(onFail, TIMEOUT_MS);
    for (const e of ok) target.addEventListener(e, onOk);
    for (const e of fail) target.addEventListener(e, onFail);
  });
}

async function image(url: string): Promise<Probe> {
  const img = new Image();
  img.src = url;
  await img.decode();
  // An SVG without its own size has none to keep.
  const sized = img.naturalWidth > 0 && img.naturalHeight > 0;
  return { kind: 'image', ...(sized ? { width: img.naturalWidth, height: img.naturalHeight } : {}) };
}

async function frame(video: HTMLVideoElement): Promise<Blob | undefined> {
  const scale = Math.min(1, THUMB_PX / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? undefined), 'image/webp', 0.8));
}

async function video(url: string): Promise<Probe> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.src = url;
  try {
    await once(v, ['loadedmetadata']);
    let duration = v.duration;
    // WebM written by MediaRecorder has no duration until its end is reached.
    if (!Number.isFinite(duration)) {
      v.currentTime = 1e9;
      await once(v, ['seeked']);
      duration = v.duration;
    }
    if (v.videoWidth === 0) throw new Error('no picture');
    v.currentTime = Number.isFinite(duration) ? Math.min(0.1, duration / 2) : 0;
    await once(v, ['seeked']);
    if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await once(v, ['loadeddata', 'canplay']);
    const thumb = await frame(v);
    return {
      kind: 'video',
      width: v.videoWidth,
      height: v.videoHeight,
      ...(Number.isFinite(duration) && duration > 0 ? { durationUs: Math.round(duration * 1e6) } : {}),
      ...(thumb ? { thumb } : {}),
    };
  } finally {
    v.removeAttribute('src');
    v.load();
  }
}

async function sound(file: File): Promise<Probe> {
  const ctx = new OfflineAudioContext(1, 1, 44_100);
  const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / PEAKS));
  const peaks: number[] = [];
  for (let i = 0; i < data.length && peaks.length < PEAKS; i += step) {
    let max = 0;
    for (let j = i; j < Math.min(i + step, data.length); j++) max = Math.max(max, Math.abs(data[j]!));
    peaks.push(Math.round(Math.min(1, max) * 100) / 100);
  }
  return { kind: 'sound', ...(buffer.duration > 0 ? { durationUs: Math.round(buffer.duration * 1e6) } : {}), peaks };
}

let fonts = 0;

async function font(file: File): Promise<Probe> {
  const face = new FontFace(`sim-probe-${++fonts}`, await file.arrayBuffer());
  await face.load();
  return { kind: 'font' };
}

/** Decodes a file as the kind its extension says; throws if this browser cannot. */
export async function probeFile(file: File, kind: MediaKind): Promise<Probe> {
  if (kind === 'sound') return sound(file);
  if (kind === 'font') return font(file);
  const url = URL.createObjectURL(file);
  try {
    return kind === 'image' ? await image(url) : await video(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Free space the browser gives this site, or null if it does not say. */
export async function freeBytes(): Promise<number | null> {
  const e = await navigator.storage?.estimate?.();
  if (!e || e.quota === undefined || e.usage === undefined) return null;
  return Math.max(0, e.quota - e.usage);
}

let persistAsked = false;

/** At the first import of the session: ask the browser to keep the files (Firefox asks the user). */
export async function persistOnce(): Promise<void> {
  if (persistAsked) return;
  persistAsked = true;
  if (await navigator.storage?.persisted?.()) return;
  await navigator.storage?.persist?.();
}
