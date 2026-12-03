// SPDX-License-Identifier: GPL-3.0-or-later
// Fonts cut down to what a device will draw (board AQ): the Chinese, Japanese
// and Korean fonts and the emoji font weigh megabytes, and a device carries
// only the characters its part of the project uses. The cut is HarfBuzz's own
// subsetter, compiled to WebAssembly (harfbuzzjs, MIT); it keeps the layout
// tables, so Arabic still joins and the variable axes still work.
import { formatFictionDate, formatFictionTime, formatNumber } from '@simulacrum/core';
import { layoutFor } from './keyboard.tsx';

interface HbExports {
  memory: WebAssembly.Memory;
  malloc(n: number): number;
  free(p: number): void;
  hb_blob_create(data: number, length: number, mode: number, user: number, destroy: number): number;
  hb_blob_destroy(blob: number): void;
  hb_blob_get_data(blob: number, length: number): number;
  hb_blob_get_length(blob: number): number;
  hb_face_create(blob: number, index: number): number;
  hb_face_destroy(face: number): void;
  hb_face_reference_blob(face: number): number;
  hb_set_add(set: number, codepoint: number): void;
  hb_subset_input_create_or_fail(): number;
  hb_subset_input_destroy(input: number): void;
  hb_subset_input_unicode_set(input: number): number;
  hb_subset_or_fail(face: number, input: number): number;
}

/** HB_MEMORY_MODE_WRITABLE: HarfBuzz may use the buffer as it is. */
const WRITABLE = 2;

export class FontSubsetter {
  private constructor(private readonly hb: HbExports) {}

  /** From the bytes of `harfbuzz-subset.wasm`, which needs no imports. */
  static async create(wasm: BufferSource | Response | Promise<Response>): Promise<FontSubsetter> {
    const source = wasm instanceof Response || wasm instanceof Promise ? await (await wasm).arrayBuffer() : wasm;
    const { instance } = await WebAssembly.instantiate(source, {});
    return new FontSubsetter(instance.exports as unknown as HbExports);
  }

  /** The font with only these characters (and the glyphs they need to be shaped). Throws if HarfBuzz refuses it. */
  subset(font: ArrayBuffer | Uint8Array, codepoints: Iterable<number>): Uint8Array {
    const hb = this.hb;
    const bytes = font instanceof Uint8Array ? font : new Uint8Array(font);
    const at = hb.malloc(bytes.byteLength);
    if (!at) throw new Error('out of memory');
    new Uint8Array(hb.memory.buffer, at, bytes.byteLength).set(bytes);
    const blob = hb.hb_blob_create(at, bytes.byteLength, WRITABLE, 0, 0);
    const face = hb.hb_face_create(blob, 0);
    hb.hb_blob_destroy(blob);
    const input = hb.hb_subset_input_create_or_fail();
    try {
      if (!input) throw new Error('subset input');
      const set = hb.hb_subset_input_unicode_set(input);
      for (const cp of codepoints) hb.hb_set_add(set, cp);
      const cut = hb.hb_subset_or_fail(face, input);
      if (!cut) throw new Error('subset refused');
      const result = hb.hb_face_reference_blob(cut);
      const length = hb.hb_blob_get_length(result);
      const data = hb.hb_blob_get_data(result, 0);
      // The memory may have grown while cutting: read it again.
      const out = length > 0 ? new Uint8Array(hb.memory.buffer, data, length).slice() : null;
      hb.hb_blob_destroy(result);
      hb.hb_face_destroy(cut);
      if (!out) throw new Error('empty subset');
      return out;
    } finally {
      if (input) hb.hb_subset_input_destroy(input);
      hb.hb_face_destroy(face);
      hb.free(at);
    }
  }
}

let shared: Promise<FontSubsetter> | null = null;

/** The subsetter in the browser: the wasm (680 KB) is fetched the first time a font is cut. */
export function browserSubsetter(): Promise<FontSubsetter> {
  shared ??= import('harfbuzzjs/dist/harfbuzz-subset.wasm?url').then((m: { default: string }) => FontSubsetter.create(fetch(m.default)));
  shared.catch(() => (shared = null));
  return shared;
}

/** Characters every device may draw whatever its text: ASCII, the replacement mark and a few signs. */
const ALWAYS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~ …–—‘’“”«»·•€%�';

/** What the fiction's formats write in this language: digits, the time and every month and weekday. */
const formats = new Map<string, string>();
function formatsOf(locale: string): string {
  const hit = formats.get(locale);
  if (hit !== undefined) return hit;
  let out = '';
  for (let d = 0; d < 10; d++) out += formatNumber(d, locale) + formatNumber(d * 1111.5, locale);
  for (let m = 0; m < 12; m++) {
    for (const day of [1, 9, 20, 28]) {
      const ms = Date.UTC(2026, m, day, m * 2, m * 5);
      out += formatFictionDate(ms, locale) + formatFictionTime(ms, locale) + formatFictionTime(ms + 12 * 3600_000, locale);
      out += new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', timeZone: 'UTC' }).format(ms);
    }
  }
  formats.set(locale, out);
  return out;
}

/** Every string inside a JSON value, keys left out. */
function strings(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
}

/**
 * The characters a device may draw: its part of the project (text, conversations,
 * scripted typing, names), its pack's literal texts, the fiction's formats and
 * the emulated keyboard for each language it uses, and a base everyone has.
 */
export function codepointsOf(slice: unknown, pack: unknown, locales: readonly string[]): Set<number> {
  const texts: string[] = [ALWAYS];
  strings(slice, texts);
  strings(pack, texts);
  for (const locale of locales) {
    texts.push(formatsOf(locale));
    for (const row of layoutFor(locale)) for (const key of row) texts.push(key.label);
  }
  const out = new Set<number>();
  for (const t of texts) for (const ch of t) out.add(ch.codePointAt(0)!);
  return out;
}
