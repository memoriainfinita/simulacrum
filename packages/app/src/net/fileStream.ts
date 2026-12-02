// SPDX-License-Identifier: GPL-3.0-or-later
// Files over the "files" data channel, in chunks: each message is a small
// JSON header (transfer, path, offset, total) and the bytes after it. The
// sender waits while the channel holds too much, so a large video never fills
// the browser's buffer; the receiver writes each file as it arrives, in order
// (the channel is ordered), without holding it whole in memory.

export const CHUNK_BYTES = 64 * 1024;
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;

export interface ChunkHeader {
  /** Transfer id. */
  t: string;
  /** Path of the file inside the transfer. */
  p: string;
  /** Offset of these bytes. */
  o: number;
  /** Size of the whole file. */
  n: number;
}

export function encodeChunk(header: ChunkHeader, bytes: Uint8Array): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + head.length + bytes.length);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  out.set(bytes, 4 + head.length);
  return out.buffer;
}

export function decodeChunk(data: ArrayBuffer): { header: ChunkHeader; bytes: Uint8Array } | null {
  try {
    if (data.byteLength < 4) return null;
    const len = new DataView(data).getUint32(0);
    if (4 + len > data.byteLength) return null;
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, len))) as ChunkHeader;
    if (typeof header.t !== 'string' || typeof header.p !== 'string' || !Number.isInteger(header.o) || !Number.isInteger(header.n)) return null;
    return { header, bytes: new Uint8Array(data, 4 + len) };
  } catch {
    return null;
  }
}

/** The part of a channel the sender needs: tests give a fake one. */
export interface ChunkChannel {
  send(data: ArrayBuffer): void;
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  readonly readyState: RTCDataChannelState;
  addEventListener(type: 'bufferedamountlow' | 'close', fn: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'bufferedamountlow' | 'close', fn: () => void): void;
}

export class TransferCancelled extends Error {}

function drained(channel: ChunkChannel): Promise<void> {
  if (channel.bufferedAmount <= HIGH_WATER) return Promise.resolve();
  channel.bufferedAmountLowThreshold = LOW_WATER;
  return new Promise((resolve, reject) => {
    const low = () => {
      channel.removeEventListener('close', closed);
      resolve();
    };
    const closed = () => {
      channel.removeEventListener('bufferedamountlow', low);
      reject(new TransferCancelled('channel closed'));
    };
    channel.addEventListener('bufferedamountlow', low, { once: true });
    channel.addEventListener('close', closed, { once: true });
  });
}

/**
 * Sends the files one after another. `onProgress` gets the bytes handed to
 * the channel minus what it still holds, so the bar follows the network.
 */
export async function sendFiles(
  channel: ChunkChannel,
  transferId: string,
  files: readonly { path: string; data: Blob }[],
  onProgress: (sentBytes: number) => void,
  cancelled: () => boolean = () => false,
): Promise<void> {
  let handed = 0;
  const report = () => onProgress(Math.max(0, handed - channel.bufferedAmount));
  for (const f of files) {
    const n = f.data.size;
    // An empty file still announces itself, so the receiver creates it.
    for (let o = 0; o === 0 || o < n; o += CHUNK_BYTES) {
      if (cancelled() || channel.readyState !== 'open') throw new TransferCancelled('cancelled');
      await drained(channel);
      const bytes = new Uint8Array(await f.data.slice(o, Math.min(n, o + CHUNK_BYTES)).arrayBuffer());
      channel.send(encodeChunk({ t: transferId, p: f.path, o, n }, bytes));
      handed += bytes.length;
      report();
      if (n === 0) break;
    }
  }
  // Until the channel has let everything go.
  while (channel.bufferedAmount > 0 && channel.readyState === 'open') {
    await new Promise((r) => setTimeout(r, 50));
    report();
  }
  report();
}

/** Where received files go: one writer per file, closed when its last byte arrives. */
export interface FileSink {
  open(path: string, size: number): Promise<{ write(bytes: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
}

/**
 * Takes the chunks of one transfer and writes them through the sink. Files
 * arrive whole and in order; `done` resolves when every expected file is
 * written, and rejects if a chunk comes out of place.
 */
export class FileReceiver {
  private chain: Promise<void> = Promise.resolve();
  private current: { path: string; size: number; at: number; writer: Awaited<ReturnType<FileSink['open']>> } | null = null;
  private remaining: Set<string>;
  private failed: unknown = null;
  private settle!: { resolve: () => void; reject: (e: unknown) => void };
  readonly done: Promise<void>;
  received = 0;

  constructor(
    readonly transferId: string,
    expected: readonly string[],
    private sink: FileSink,
    private onProgress: (bytes: number) => void = () => {},
  ) {
    this.remaining = new Set(expected);
    this.done = new Promise((resolve, reject) => (this.settle = { resolve, reject }));
    if (this.remaining.size === 0) this.settle.resolve();
  }

  take(header: ChunkHeader, bytes: Uint8Array): void {
    // Copied: the message's buffer is not ours once this returns.
    const copy = bytes.slice();
    this.chain = this.chain.then(() => this.write(header, copy)).catch((e) => this.fail(e));
  }

  async abort(): Promise<void> {
    this.failed ??= new TransferCancelled('aborted');
    await this.chain;
    await this.current?.writer.abort().catch(() => {});
    this.current = null;
    this.settle.reject(this.failed);
  }

  private async fail(e: unknown) {
    if (this.failed) return;
    this.failed = e;
    await this.current?.writer.abort().catch(() => {});
    this.current = null;
    this.settle.reject(e);
  }

  private async write(h: ChunkHeader, bytes: Uint8Array) {
    if (this.failed) return;
    if (!this.current) {
      if (h.o !== 0 || !this.remaining.has(h.p)) throw new Error(`unexpected chunk ${h.p}@${h.o}`);
      this.current = { path: h.p, size: h.n, at: 0, writer: await this.sink.open(h.p, h.n) };
    }
    const c = this.current;
    if (h.p !== c.path || h.o !== c.at) throw new Error(`chunk out of place ${h.p}@${h.o}`);
    if (bytes.length > 0) await c.writer.write(bytes);
    c.at += bytes.length;
    this.received += bytes.length;
    this.onProgress(this.received);
    if (c.at >= c.size) {
      await c.writer.close();
      this.current = null;
      this.remaining.delete(c.path);
      if (this.remaining.size === 0) this.settle.resolve();
    }
  }
}
