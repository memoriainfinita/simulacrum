// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { CHUNK_BYTES, decodeChunk, encodeChunk, FileReceiver, sendFiles, type ChunkChannel, type FileSink } from '../src/net/fileStream.ts';

function fakeChannel(deliver: (data: ArrayBuffer) => void): ChunkChannel & { sent: number } {
  return {
    sent: 0,
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    readyState: 'open',
    send(data) {
      this.sent++;
      deliver(data);
    },
    addEventListener() {},
    removeEventListener() {},
  };
}

function memorySink() {
  const files = new Map<string, Uint8Array>();
  const sink: FileSink = {
    async open(path) {
      const parts: Uint8Array[] = [];
      return {
        write: async (b) => void parts.push(b),
        close: async () => {
          const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
          let at = 0;
          for (const p of parts) (all.set(p, at), (at += p.length));
          files.set(path, all);
        },
        abort: async () => {},
      };
    },
  };
  return { files, sink };
}

describe('file stream', () => {
  it('round-trips a header and bytes', () => {
    const c = decodeChunk(encodeChunk({ t: 't-1', p: 'assets/a.png', o: 0, n: 3 }, new Uint8Array([1, 2, 3])));
    expect(c?.header).toEqual({ t: 't-1', p: 'assets/a.png', o: 0, n: 3 });
    expect([...c!.bytes]).toEqual([1, 2, 3]);
    expect(decodeChunk(new ArrayBuffer(2))).toBeNull();
  });

  it('sends files in chunks and the receiver writes them whole, empty ones too', async () => {
    const big = new Uint8Array(CHUNK_BYTES * 2 + 10).map((_, i) => i % 251);
    const { files, sink } = memorySink();
    const receiver = new FileReceiver('t-1', ['scenes/s.json', 'assets/v.mp4', 'assets/empty'], sink);
    const ch = fakeChannel((d) => {
      const c = decodeChunk(d)!;
      receiver.take(c.header, c.bytes);
    });
    let progress = 0;
    await sendFiles(ch, 't-1', [
      { path: 'scenes/s.json', data: new Blob(['{}']) },
      { path: 'assets/v.mp4', data: new Blob([big]) },
      { path: 'assets/empty', data: new Blob([]) },
    ], (n) => (progress = n));
    await receiver.done;
    expect(ch.sent).toBe(1 + 3 + 1);
    expect(progress).toBe(2 + big.length);
    expect(new TextDecoder().decode(files.get('scenes/s.json'))).toBe('{}');
    expect(files.get('assets/v.mp4')).toEqual(big);
    expect(files.get('assets/empty')?.length).toBe(0);
  });

  it('fails on a chunk out of place', async () => {
    const { sink } = memorySink();
    const receiver = new FileReceiver('t-1', ['a'], sink);
    receiver.take({ t: 't-1', p: 'a', o: 5, n: 10 }, new Uint8Array(5));
    await expect(receiver.done).rejects.toThrow(/unexpected/);
  });
});
