// SPDX-License-Identifier: GPL-3.0-or-later
// The clean video's sound (board T): the sounds and videos the device played,
// mixed without playing them (OfflineAudioContext), each segment from where
// it started to where it stopped, in the video's time. A medium that cannot
// be decoded (a video without sound) is left out.
import type { AudioSegment, EngineContext } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';

export const SAMPLE_RATE = 48_000;

export async function mixAudio(segments: readonly AudioSegment[], durationUs: number, ctx: EngineContext, files: MediaFiles): Promise<AudioBuffer | null> {
  if (segments.length === 0) return null;
  const length = Math.max(1, Math.ceil((durationUs / 1e6) * SAMPLE_RATE));
  const mix = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: SAMPLE_RATE });
  const decoded = new Map<string, AudioBuffer | null>();
  for (const id of new Set(segments.map((s) => s.mediaId))) {
    const file = ctx.media.get(id)?.file;
    let buffer: AudioBuffer | null = null;
    try {
      const url = file ? await files.url(file) : null;
      if (url) buffer = await mix.decodeAudioData(await (await fetch(url)).arrayBuffer());
    } catch {
      buffer = null;
    }
    decoded.set(id, buffer);
  }
  let any = false;
  for (const s of segments) {
    const buffer = decoded.get(s.mediaId);
    if (!buffer || s.toUs <= s.fromUs) continue;
    const source = mix.createBufferSource();
    source.buffer = buffer;
    source.loop = s.loop;
    source.connect(mix.destination);
    let offset = s.offsetUs / 1e6;
    if (s.loop) offset %= buffer.duration;
    else if (offset >= buffer.duration) continue;
    source.start(s.fromUs / 1e6, offset);
    source.stop(s.toUs / 1e6);
    any = true;
  }
  return any ? mix.startRendering() : null;
}
