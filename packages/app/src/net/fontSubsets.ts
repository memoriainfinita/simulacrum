// SPDX-License-Identifier: GPL-3.0-or-later
// The fonts a device is sent (board AQ): the Chinese, Japanese, Korean and
// emoji fonts its pack may use, cut to the characters its part of a scene
// draws, as subsets/<hash>.<ext>; any other font goes whole. The name
// comes from the font (and, for the app's own, the app's version) and the
// characters, so it is known without cutting: the part names its files, and
// a font whose characters did not change is not sent again. The cut runs only
// when the files are planned. A font none of whose scripts the part writes
// is not sent: the device never asks for it.
import { projectForActor, type Project } from '@simulacrum/core';
import { SCRIPT_RANGES } from '../system/fonts.ts';
import { fallbackRef, packOf } from '../system/packs.ts';
import { codepointsOf, type FontSubsetter } from '../system/subset.ts';

export interface SubsetFile {
  /** Where the device keeps it: subsets/<hash>.<ext>. */
  path: string;
  /** The font as located: `app:fonts/...` or `systems/<folder>/fonts/...`. */
  font: string;
  codepoints: readonly number[];
}

/** Scripts whose fonts are cut: Chinese, Japanese, Korean and emoji, megabytes each. */
const CUT: ReadonlySet<string> = new Set(['han', 'kana', 'hangul', 'emoji']);

const parsed = new Map<string, [number, number][]>();
function rangesOf(css: string): [number, number][] {
  let out = parsed.get(css);
  if (!out) {
    out = css.split(',').map((r) => {
      const [a, b] = r.trim().replace(/^U\+/i, '').split('-');
      const lo = parseInt(a!, 16);
      return [lo, b === undefined ? lo : parseInt(b, 16)] as [number, number];
    });
    parsed.set(css, out);
  }
  return out;
}

/** 64 bits of FNV-1a in two halves, as 16 hex digits: a name, not a check. */
export function nameHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 15);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * A device's part of the scenes, its system naming the fonts cut for it, and
 * those fonts. `version` tells the app's fonts of one version from another's.
 */
export function actorSlice(project: Project, deviceId: string, sceneIds: readonly string[], version: string): { slice: Project; subsets: SubsetFile[] } {
  const slice = projectForActor(project, deviceId, sceneIds);
  let device = slice.devices[0];
  let ref = device && slice.systems.find((s) => s.id === device!.profile.systemId);
  // A pack in the trash: the device draws with the built-in one of its type, so it is sent that one, to take its cuts.
  const stand = device && !ref ? fallbackRef(device.type) : null;
  if (device && stand) {
    device = { ...device, profile: { ...device.profile, systemId: stand.id } };
    slice.devices = [device];
    slice.systems = [...slice.systems.filter((s) => s.id !== stand.id), stand];
    ref = stand;
  }
  const pack = device && ref ? packOf(project, ref.id, device.type) : null;
  if (!device || !ref || !pack) return { slice, subsets: [] };
  const locales = [...new Set(slice.scenes.flatMap((s) => [s.locale, ...s.participants.map((p) => p.locale).filter((l): l is string => l !== undefined)]))];
  const all = [...codepointsOf(slice, pack, locales)].sort((x, y) => x - y);
  const subsets: SubsetFile[] = [];
  const names: Record<string, string> = {};
  for (const font of pack.fonts) {
    // Only the heavy ones (board AQ): any other goes whole, so text that reaches the device live still has its letters.
    if (names[font.file] || font.scripts.length === 0 || !font.scripts.every((s) => CUT.has(s))) continue;
    const css = font.scripts.map((s) => SCRIPT_RANGES[s]);
    const ranges = css.every((r) => r !== null) ? css.flatMap((r) => rangesOf(r!)) : null;
    const codepoints = ranges ? all.filter((cp) => ranges.some(([lo, hi]) => cp >= lo && cp <= hi)) : all;
    if (codepoints.length === 0) continue;
    const identity = font.file.startsWith('app:') ? `${version}\n${font.file}` : font.file;
    const path = `subsets/${nameHash(`${identity}\n${codepoints.join(',')}`)}.${/\.otf$/i.test(font.file) ? 'otf' : 'ttf'}`;
    names[font.file] = path;
    subsets.push({ path, font: font.file, codepoints });
  }
  if (subsets.length > 0) slice.systems = slice.systems.map((s) => (s === ref ? { ...s, subsets: names } : s));
  return { slice, subsets };
}

/**
 * The file a device is sent for a subset: the font cut, or the whole font if
 * HarfBuzz cannot read it (a WOFF2, say), so the device still draws with it.
 */
export async function cutFont(file: SubsetFile, read: (font: string) => Promise<Blob | null>, subsetter: () => Promise<FontSubsetter>): Promise<Blob | null> {
  const whole = await read(file.font).catch(() => null);
  if (!whole) return null;
  try {
    const hb = await subsetter();
    return new Blob([(hb.subset(await whole.arrayBuffer(), file.codepoints)) as Uint8Array<ArrayBuffer>], { type: 'font/ttf' });
  } catch {
    return whole;
  }
}
