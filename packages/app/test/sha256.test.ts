// SPDX-License-Identifier: GPL-3.0-or-later
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashBlob, Sha256 } from '../src/ports/sha256.ts';

const node = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

describe('sha256', () => {
  it('matches the known vectors', () => {
    expect(new Sha256().hex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(new Sha256().update(new TextEncoder().encode('abc')).hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('gives the same hash whatever the chunks, at every padding boundary', () => {
    for (const size of [1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_003]) {
      const data = new Uint8Array(size).map((_, i) => (i * 31 + 7) & 0xff);
      const sha = new Sha256();
      for (let i = 0; i < size; i += 37) sha.update(data.subarray(i, i + 37));
      expect(sha.hex()).toBe(node(data));
    }
  });

  it('hashes a blob as a stream', async () => {
    const data = new Uint8Array(300_000).map((_, i) => i & 0xff);
    expect(await hashBlob(new Blob([data]))).toBe(node(data));
  });
});
