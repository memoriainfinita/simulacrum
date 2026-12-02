// SPDX-License-Identifier: GPL-3.0-or-later
// The pack's own fonts (board AQ). The runtime draws only with them, so that
// what is filmed and the clean video match whatever the device has installed.
// Each font is registered once under an alias of its own (two packs may both
// call a font "Inter"), limited to the ranges of its scripts so the browser
// only downloads the ones the text needs. The stage sets `--sim-fonts` to the
// pack's stack for the fiction's language; typography roles read it.
import { useEffect } from 'preact/hooks';
import type { SystemPack } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';

type Script = SystemPack['scripts'][number];
type Font = SystemPack['fonts'][number];

/** Unicode ranges of each script, as CSS `unicode-range`. `other` has none: the whole font. */
export const SCRIPT_RANGES: Record<Script, string | null> = {
  latin: 'U+0000-02FF, U+1E00-1EFF, U+2000-22FF, U+2460-24FF, U+25A0-25FF, U+2C60-2C7F, U+A720-A7FF, U+FB00-FB06',
  greek: 'U+0370-03FF, U+1F00-1FFF',
  cyrillic: 'U+0400-052F, U+1C80-1C8F, U+2DE0-2DFF, U+A640-A69F',
  arabic: 'U+0600-06FF, U+0750-077F, U+0870-08FF, U+200C-200F, U+FB50-FDFF, U+FE70-FEFF',
  hebrew: 'U+0590-05FF, U+200C-200F, U+FB1D-FB4F',
  han: 'U+2E80-2FDF, U+3000-303F, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF, U+20000-3134F',
  kana: 'U+3000-30FF, U+31F0-31FF, U+FF00-FFEF',
  hangul: 'U+1100-11FF, U+3000-303F, U+3130-318F, U+A960-A97F, U+AC00-D7FF, U+FF00-FFEF',
  emoji:
    'U+00A9, U+00AE, U+200D, U+203C, U+2049, U+2122, U+2139, U+2194-21AA, U+231A-23FF, U+24C2, U+25AA-27BF, U+2934-2935, U+2B05-2B55, U+3030, U+303D, U+3297, U+3299, U+FE0F, U+1F000-1FAFF, U+E0020-E007F',
  other: null,
};

/** Scripts a language writes in first; its fonts go to the front of the stack. */
function scriptsOf(locale: string): Script[] {
  const lang = locale.toLowerCase().split(/[-_]/)[0] ?? '';
  if (lang === 'ja') return ['kana', 'han'];
  if (lang === 'zh') return ['han'];
  if (lang === 'ko') return ['hangul'];
  if (['ar', 'fa', 'ur', 'ps', 'sd', 'ug', 'ku'].includes(lang)) return ['arabic'];
  if (['he', 'yi'].includes(lang)) return ['hebrew'];
  if (['el'].includes(lang)) return ['greek'];
  if (['ru', 'uk', 'bg', 'sr', 'mk', 'be', 'kk', 'ky', 'mn', 'tg'].includes(lang)) return ['cyrillic'];
  return ['latin'];
}

/** A short, stable hash for aliases. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** The family name a font is registered under. */
export const fontAlias = (pack: Pick<SystemPack, 'id'>, font: Pick<Font, 'family' | 'file'>) => `sim-${hash(`${pack.id}\n${font.family}\n${font.file}`)}`;

/**
 * The pack's fonts in the order the stage looks for a glyph: those of the
 * language's own scripts first (Japanese and Chinese share the han range but
 * not the shapes), then the rest as the pack declares them, emojis last.
 * Null when the pack has no fonts: the typography roles keep their own families.
 */
export function fontStack(pack: SystemPack | null, locale: string): string | null {
  if (!pack || pack.fonts.length === 0) return null;
  const first = scriptsOf(locale);
  // Best: a font of the language's first script and nothing else (Japanese: kana and han; Chinese: han
  // alone, so the Chinese font goes before the Japanese one that also covers it).
  const rank = (f: Font) => {
    if (f.scripts.every((s) => s === 'emoji')) return 4;
    const own = f.scripts.includes(first[0]!);
    if (own && f.scripts.every((s) => first.includes(s))) return 0;
    if (own) return 1;
    return f.scripts.some((s) => first.includes(s)) ? 2 : 3;
  };
  const ordered = pack.fonts.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i);
  return ordered.map(({ f }) => `"${fontAlias(pack, f)}"`).join(', ');
}

const SIZE = /^(.*?\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\s*\/\s*[^\s,]+)?)\s+(.+)$/;

/**
 * A typography role (CSS `font` shorthand) that takes its families from the
 * stage's `--sim-fonts`, falling back to its own outside a stage.
 */
export function withPackFonts(font: string): string {
  const m = SIZE.exec(font.trim());
  return m ? `${m[1]} var(--sim-fonts, ${m[2]})` : font;
}

/** Files of a located pack: `app:` for the ones the app carries, otherwise a path in the project's files. */
export async function packFileUrl(file: string, files: MediaFiles): Promise<string | null> {
  if (file.startsWith('app:')) return new URL(file.slice(4), document.baseURI).href;
  return files.url(file).catch(() => null);
}

/** Scripts the fiction's language needs that no font of the pack covers. */
export function missingScripts(pack: SystemPack, locale: string): Script[] {
  const covered = new Set(pack.fonts.flatMap((f) => f.scripts));
  return scriptsOf(locale).filter((s) => !covered.has(s));
}

/** The style that gives a stage, a screen or a rest screen the pack's font stack. */
export function fontVar(pack: SystemPack | null, locale: string): Record<string, string> {
  const stack = fontStack(pack, locale);
  return stack ? { '--sim-fonts': stack } : {};
}

/** Registers the pack's fonts while the component is shown. */
export function usePackFonts(pack: SystemPack | null, files: MediaFiles): void {
  useEffect(() => registerPackFonts(pack, files), [pack, files]);
}

const registered = new Set<string>();

/** Registers the pack's fonts with the document, once each. They download when text needs them. */
export function registerPackFonts(pack: SystemPack | null, files: MediaFiles): void {
  if (!pack || typeof FontFace === 'undefined') return;
  for (const font of pack.fonts) {
    const alias = fontAlias(pack, font);
    if (registered.has(alias)) continue;
    registered.add(alias);
    void packFileUrl(font.file, files).then((url) => {
      if (!url) return registered.delete(alias);
      const ranges = font.scripts.map((s) => SCRIPT_RANGES[s]);
      const descriptors: FontFaceDescriptors = { weight: '1 1000', display: 'block' };
      if (ranges.every((r) => r !== null)) descriptors.unicodeRange = ranges.join(', ');
      document.fonts.add(new FontFace(alias, `url("${url}")`, descriptors));
    });
  }
}
