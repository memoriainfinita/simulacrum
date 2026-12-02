// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { codepointsOf, FontSubsetter } from '../src/system/subset.ts';

const require = createRequire(import.meta.url);
const font = (file: string) => readFileSync(new URL(`../public/fonts/${file}`, import.meta.url));
let hb: FontSubsetter;

beforeAll(async () => {
  hb = await FontSubsetter.create(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')));
});

const cps = (s: string) => [...s].map((c) => c.codePointAt(0)!);
const isSfnt = (b: Uint8Array) => b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0;

describe('font subsets', () => {
  it('cuts a Latin font to a few characters', () => {
    const full = font('inter/Inter.ttf');
    const cut = hb.subset(full, cps('Hola Marta'));
    expect(isSfnt(cut)).toBe(true);
    expect(cut.byteLength).toBeLessThan(full.byteLength / 5);
  });

  it('cuts the Japanese font to a message, and the emoji font to two emojis', () => {
    const jp = hb.subset(font('noto-sans-jp/NotoSansJP.ttf'), cps('今向かってる。動かないで。'));
    expect(isSfnt(jp)).toBe(true);
    expect(jp.byteLength).toBeLessThan(200_000);
    const emoji = hb.subset(font('noto-color-emoji/NotoColorEmoji-COLRv1.ttf'), cps('👍🎬'));
    expect(isSfnt(emoji)).toBe(true);
    expect(emoji.byteLength).toBeLessThan(100_000);
  });

  it('refuses what is not a font', () => {
    expect(() => hb.subset(new Uint8Array([1, 2, 3, 4]), cps('a'))).toThrow();
  });

  it('collects the text of the device, its pack, the fiction formats and the keyboard', () => {
    const set = codepointsOf({ name: 'x', screens: [{ text: 'مرحبا' }] }, { components: [{ text: 'ありがとう' }] }, ['ar-EG', 'ja-JP']);
    for (const ch of 'مرحباありがとう٣') expect(set.has(ch.codePointAt(0)!), ch).toBe(true);
    // Japanese months and weekdays: 月 and 曜.
    expect(set.has('月'.codePointAt(0)!)).toBe(true);
    expect(set.has('曜'.codePointAt(0)!)).toBe(true);
  });
});
