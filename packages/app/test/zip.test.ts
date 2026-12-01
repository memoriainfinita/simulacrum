// SPDX-License-Identifier: GPL-3.0-or-later
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Crc32, readZip, safePath, writeZip, ZipError, type ZipInput } from '../src/ports/zip.ts';

const text = (s: string) => new Blob([s]);
const bytes = (n: number, seed = 1) => new Blob([new Uint8Array(n).map((_, i) => (i * 31 + seed) & 0xff)]);

async function roundTrip(inputs: ZipInput[], options = {}) {
  const zip = await writeZip(inputs, options);
  const entries = await readZip(zip);
  expect(entries.map((e) => e.path)).toEqual(inputs.map((i) => i.path));
  for (const [i, e] of entries.entries()) {
    const want = new Uint8Array(await inputs[i]!.data.arrayBuffer());
    const got = new Uint8Array(await (await e.read()).arrayBuffer());
    expect(got).toEqual(want);
    expect(e.size).toBe(want.length);
  }
  return { zip, entries };
}

const sample = (): ZipInput[] => [
  { path: 'project.json', data: text(JSON.stringify({ name: 'Llamada de Marta', ñ: 'acentos áéí' }).repeat(50)), compress: true },
  { path: 'assets/tono-1.ogg', data: bytes(5000), compress: false },
  { path: 'assets/vacío.png', data: new Blob([]), compress: false },
  { path: 'logs/t1.1.dev-a.jsonl', data: text('{"a":1}\n'.repeat(200)), compress: true },
];

describe('zip', () => {
  it('computes CRC-32 like zlib', () => {
    const data = new Uint8Array(1000).map((_, i) => i & 0xff);
    expect(new Crc32().update(data.subarray(0, 333)).update(data.subarray(333)).value()).toBe(crc32(data));
    expect(new Crc32().value()).toBe(0);
  });

  it('reads back what it writes: deflated text, stored media, an empty file, UTF-8 names', async () => {
    const { entries } = await roundTrip(sample());
    expect(entries[0]!.compressedSize).toBeLessThan(entries[0]!.size);
    expect(entries[1]!.compressedSize).toBe(5000);
  });

  it('writes ZIP64 fields when sizes, offsets and counts pass the limit', async () => {
    const { zip } = await roundTrip(sample(), { zip64At: 1000, zip64Entries: 2 });
    const tail = new DataView(await zip.slice(zip.size - 42).arrayBuffer());
    expect(tail.getUint32(0, true)).toBe(0x07064b50);
    expect(tail.getUint16(20 + 10, true)).toBe(0xffff);
  });

  it('refuses a file that is not an archive, one cut short and one with a bad byte', async () => {
    await expect(readZip(text('hola, esto no es un zip, aunque tenga más de 22 bytes'))).rejects.toMatchObject({ code: 'notZip' });
    const zip = await writeZip(sample());
    await expect(readZip(zip.slice(0, zip.size - 30))).rejects.toBeInstanceOf(ZipError);
    const buf = new Uint8Array(await zip.arrayBuffer());
    // A byte of the stored medium: its CRC no longer matches.
    const at = buf.findIndex((_, i) => i > 200 && buf[i] === ((7 * 31 + 1) & 0xff) && buf[i + 1] === ((8 * 31 + 1) & 0xff));
    buf[at] = buf[at]! ^ 0xff;
    const entries = await readZip(new Blob([buf]));
    await expect(entries[1]!.read()).rejects.toMatchObject({ code: 'crc' });
  });

  it('refuses names that leave the folder, and the same name twice', async () => {
    for (const p of ['../x', '/etc/x', 'a/../../x', 'a\\b', 'C:/x', 'a//b', './x']) expect(safePath(p)).toBe(false);
    for (const p of ['project.json', 'assets/a b.png', 'logs/x.1.y.jsonl']) expect(safePath(p)).toBe(true);
    await expect(writeZip([{ path: '../x', data: text('x'), compress: false }])).rejects.toMatchObject({ code: 'badPath' });
    await expect(writeZip([{ path: 'a', data: text('x'), compress: false }, { path: 'a', data: text('y'), compress: false }])).rejects.toMatchObject({ code: 'badPath' });
  });
});
