// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { fontAlias, fontStack, missingScripts, withPackFonts } from '../src/system/fonts.ts';
import { builtinPack, packOf } from '../src/system/packs.ts';

const pack = () => {
  const r = builtinPack('systems/movil-oscuro');
  if (r?.status !== 'ok') throw new Error(JSON.stringify(r));
  return r.value;
};
const alias = (family: string) => {
  const p = pack();
  return `"${fontAlias(p, p.fonts.find((f) => f.family === family)!)}"`;
};

describe('pack fonts', () => {
  it('puts the fonts of the language first, emojis last', () => {
    const ja = fontStack(pack(), 'ja-JP')!.split(', ');
    expect(ja[0]).toBe(alias('Noto Sans JP'));
    expect(ja.indexOf(alias('Noto Sans JP'))).toBeLessThan(ja.indexOf(alias('Noto Sans SC')));
    const zh = fontStack(pack(), 'zh-CN')!.split(', ');
    expect(zh.indexOf(alias('Noto Sans SC'))).toBeLessThan(zh.indexOf(alias('Noto Sans JP')));
    for (const stack of [ja, zh, fontStack(pack(), 'es-ES')!.split(', ')]) expect(stack.at(-1)).toBe(alias('Noto Color Emoji'));
    expect(fontStack(pack(), 'es-ES')!.split(', ')[0]).toBe(alias('Inter'));
    expect(fontStack({ ...pack(), fonts: [] }, 'es-ES')).toBeNull();
  });

  it('gives two packs with a font of the same name their own aliases', () => {
    const font = { family: 'Inter', file: 'fonts/inter/Inter.ttf' };
    expect(fontAlias({ id: 'a' }, font)).not.toBe(fontAlias({ id: 'b' }, font));
  });

  it('lets typography roles take the stage stack, keeping their own families as fallback', () => {
    expect(withPackFonts('600 15px Inter, sans-serif')).toBe('600 15px var(--sim-fonts, Inter, sans-serif)');
    expect(withPackFonts('italic 300 84px/1.2 Inter')).toBe('italic 300 84px/1.2 var(--sim-fonts, Inter)');
    expect(withPackFonts('caption')).toBe('caption');
  });

  it('says which scripts of the language the pack does not cover', () => {
    expect(missingScripts(pack(), 'ar-EG')).toEqual([]);
    expect(missingScripts({ ...pack(), fonts: pack().fonts.filter((f) => f.family === 'Inter') }, 'he-IL')).toEqual(['hebrew']);
  });

  it('locates the files of a built-in pack in the app and those of an own pack in the project', () => {
    const own = { ...pack(), id: 'own' };
    const located = packOf({ systems: [{ id: 's1', name: 'Móvil oscuro', path: 'systems/movil-oscuro' }, { id: 's2', name: 'Propio', path: 'systems/propio/', pack: own }] }, 's1')!;
    expect(located.fonts[0]!.file).toBe('app:fonts/inter/Inter.ttf');
    const mine = packOf({ systems: [{ id: 's2', name: 'Propio', path: 'systems/propio/', pack: own }] }, 's2')!;
    expect(mine.fonts[0]!.file).toBe('systems/propio/fonts/inter/Inter.ttf');
    expect(packOf({ systems: [{ id: 's2', name: 'Propio', path: 'systems/propio/', pack: own }] }, 's2')).toBe(mine);
  });

  it('every built-in font file is in the app, with its licence beside it', async () => {
    const { existsSync } = await import('node:fs');
    for (const f of pack().fonts) {
      const path = new URL(`../public/${f.file}`, import.meta.url);
      expect(existsSync(path), f.file).toBe(true);
      expect(existsSync(new URL('OFL.txt', path)) || existsSync(new URL('LICENSE.txt', path)), f.file).toBe(true);
      expect(f.license).toBe('OFL-1.1');
    }
  });
});
