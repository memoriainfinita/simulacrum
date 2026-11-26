// SPDX-License-Identifier: GPL-3.0-or-later
// Sounds follow the engine state, not loose play and stop effects: each frame
// the player starts what the state says is playing (from its position) and
// stops what is no longer there. Resuming, pausing and seeking need nothing else.
import type { Media } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';

export interface WantedSound {
  key: number;
  mediaId: string;
  offsetUs: number;
  loop: boolean;
}

export class SoundPlayer {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  /** Silent output, for tests and rehearsals on a shared machine. Videos read it too. */
  muted = false;
  private readonly buffers = new Map<string, AudioBuffer | 'loading' | 'missing'>();
  private readonly playing = new Map<number, AudioBufferSourceNode>();

  constructor(
    private readonly media: ReadonlyMap<string, Media>,
    private readonly files: MediaFiles,
  ) {}

  /** Browsers only let audio start after a gesture: call this from one (the tap that enters full screen). */
  unlock(): void {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.output = this.context.createGain();
      this.output.connect(this.context.destination);
    }
    void this.context.resume();
  }

  sync(wanted: readonly WantedSound[], clockRunning: boolean): void {
    const keep = new Set(clockRunning ? wanted.map((w) => w.key) : []);
    for (const [key, source] of this.playing) {
      if (keep.has(key)) continue;
      source.stop();
      this.playing.delete(key);
    }
    if (this.output) this.output.gain.value = this.muted ? 0 : 1;
    if (!clockRunning || !this.context || !this.output || this.context.state !== 'running') return;
    for (const w of wanted) {
      if (this.playing.has(w.key)) continue;
      const buffer = this.buffer(w.mediaId);
      if (!buffer) continue;
      let offset = Math.max(0, w.offsetUs) / 1e6;
      if (w.loop) offset %= buffer.duration;
      else if (offset >= buffer.duration) continue;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.loop = w.loop;
      source.connect(this.output);
      source.start(0, offset);
      this.playing.set(w.key, source);
    }
  }

  stopAll(): void {
    this.sync([], false);
  }

  private buffer(mediaId: string): AudioBuffer | null {
    const found = this.buffers.get(mediaId);
    if (found instanceof AudioBuffer) return found;
    if (found) return null;
    const media = this.media.get(mediaId);
    if (!media || !this.context) return null;
    this.buffers.set(mediaId, 'loading');
    const context = this.context;
    void (async () => {
      try {
        const url = await this.files.url(media.file);
        if (!url) throw new Error('missing');
        const bytes = await (await fetch(url)).arrayBuffer();
        this.buffers.set(mediaId, await context.decodeAudioData(bytes));
      } catch {
        this.buffers.set(mediaId, 'missing');
      }
    })();
    return null;
  }
}
