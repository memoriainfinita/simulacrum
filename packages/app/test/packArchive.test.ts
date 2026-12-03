// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { SystemPack } from '@simulacrum/core';
import { exportPack, readPackArchive, sniff } from '../src/system/packArchive.ts';
import { builtinPack } from '../src/system/packs.ts';
import { readZip, writeZip } from '../src/ports/zip.ts';

const FONT = new Uint8Array([0x00, 0x01, 0x00, 0x00, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const bytes = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);

const own = (): SystemPack => {
  const r = builtinPack('systems/movil-oscuro');
  if (r?.status !== 'ok') throw new Error('pack');
  const pack = structuredClone(r.value);
  pack.fonts = [{ family: 'Mía', file: 'fonts/mia.ttf', scripts: ['latin'], license: 'OFL-1.1' }, { ...pack.fonts[0]!, file: 'app:fonts/inter/Inter.ttf' }];
  pack.components[0]!.root.children = [...(pack.components[0]!.root.children ?? []), { id: 'logo', kind: 'image', image: 'images/logo.png' }];
  return pack;
};

describe('a pack as a ZIP', () => {
  it('knows fonts and images by their first bytes, and nothing else', () => {
    expect(sniff(FONT)).toBe('font');
    expect(sniff(new TextEncoder().encode('wOF2xxxx'))).toBe('font');
    expect(sniff(PNG)).toBe('image');
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image');
    expect(sniff(SVG)).toBeNull();
    expect(sniff(new TextEncoder().encode('export const x = 1;'))).toBeNull();
  });

  it('exports the whole pack, the app fonts inside, and reads it back', async () => {
    const files = new Map([
      ['systems/mio/fonts/mia.ttf', bytes(FONT)],
      ['systems/mio/images/logo.png', bytes(PNG)],
    ]);
    const out = await exportPack(own(), 'systems/mio', { read: async (p) => (files.get(p) as File | undefined) ?? null }, async (p) => (p === 'fonts/inter/Inter.ttf' ? bytes(FONT) : null));
    expect(out.missing).toEqual([]);
    expect((await readZip(out.blob)).map((e) => e.path).sort()).toEqual(['fonts/Inter.ttf', 'fonts/mia.ttf', 'images/logo.png', 'pack.json']);
    const back = await readPackArchive(out.blob);
    expect(back.status).toBe('ok');
    if (back.status !== 'ok') return;
    expect(back.pack.fonts.map((f) => f.file)).toEqual(['fonts/mia.ttf', 'fonts/Inter.ttf']);
    expect([...back.files.keys()].sort()).toEqual(['fonts/Inter.ttf', 'fonts/mia.ttf', 'images/logo.png']);
    expect(back.rejected).toEqual([]);
    expect(back.missing).toEqual([]);
  });

  it('leaves out code and SVG, and says what the pack then lacks', async () => {
    const pack = own();
    const zip = await writeZip([
      { path: 'nave/pack.json', data: new Blob([JSON.stringify(pack)]), compress: false },
      { path: 'nave/fonts/mia.ttf', data: bytes(FONT), compress: false },
      { path: 'nave/images/logo.png', data: bytes(SVG), compress: false },
      { path: 'nave/efectos.js', data: new Blob(['alert(1)']), compress: false },
    ]);
    const r = await readPackArchive(zip);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.rejected.sort()).toEqual(['efectos.js', 'images/logo.png']);
    expect(r.missing).toEqual(['images/logo.png']);
    expect([...r.files.keys()]).toEqual(['fonts/mia.ttf']);
  });

  it('an app file the app does not carry is missing; a ZIP without pack.json is not a pack', async () => {
    const pack = own();
    pack.fonts[1] = { ...pack.fonts[1]!, file: 'app:fonts/nope.ttf' };
    const r = await readPackArchive(await writeZip([{ path: 'pack.json', data: new Blob([JSON.stringify(pack)]), compress: false }, { path: 'fonts/mia.ttf', data: bytes(FONT), compress: false }]));
    expect(r.status === 'ok' && r.missing).toEqual(['images/logo.png', 'app:fonts/nope.ttf']);
    expect((await readPackArchive(await writeZip([{ path: 'x.txt', data: new Blob(['x']), compress: false }]))).status).toBe('notPack');
    expect((await readPackArchive(new Blob(['not a zip']))).status).toBe('notPack');
  });
});
