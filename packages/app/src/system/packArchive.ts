// SPDX-License-Identifier: GPL-3.0-or-later
// A pack on its own, as a ZIP (board AG): pack.json, its fonts under fonts/
// and its images under images/. Exporting carries the whole fonts, the app's
// too, so the ZIP stands alone. Importing reads it without writing anything:
// a pack is data only, so each file is known by its first bytes (a font, or a
// PNG, JPEG, WebP or AVIF image) and anything else, SVG and code included,
// is left out and named.
import { APP_FILE, isAppFile, loadSystemPack, packFiles, type Part, type SystemPack } from '@simulacrum/core';
import type { MediaStore } from '../ports/mediaFiles.ts';
import { readZip, safePath, writeZip, ZipError, type ZipInput } from '../ports/zip.ts';
import { appFiles } from './packs.ts';

export const PACK_JSON = 'pack.json';
export const PACK_ACCEPT = '.zip,application/zip';

/** What a file is, by its first bytes. */
export function sniff(head: Uint8Array): 'font' | 'image' | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  const ascii = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)));
  if (at(0, 0x00, 0x01, 0x00, 0x00) || ascii(0, 'OTTO') || ascii(0, 'true') || ascii(0, 'wOFF') || ascii(0, 'wOF2') || ascii(0, 'ttcf')) return 'font';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image';
  if (ascii(4, 'ftyp') && (ascii(8, 'avif') || ascii(8, 'avis'))) return 'image';
  return null;
}

const baseName = (path: string) => path.split('/').pop() ?? path;

function mapFiles(pack: SystemPack, to: (file: string) => string): SystemPack {
  const part = (p: Part): Part => ({
    ...p,
    ...(typeof p.image === 'string' ? { image: to(p.image) } : {}),
    ...(p.children ? { children: p.children.map(part) } : {}),
  });
  return { ...pack, fonts: pack.fonts.map((f) => ({ ...f, file: to(f.file) })), components: pack.components.map((c) => ({ ...c, root: part(c.root) })) };
}

export interface ExportedPack {
  blob: Blob;
  /** Files of the pack that could not be read (an app font this browser cannot reach offline): the ZIP goes without them. */
  missing: string[];
}

/**
 * The pack as a ZIP. `folder` is the project's folder of an own pack; null
 * for a built-in pack, whose files are all the app's.
 */
export async function exportPack(pack: SystemPack, folder: string | null, files: Pick<MediaStore, 'read'>, fetchApp: (path: string) => Promise<Blob | null> = fetchAppFile): Promise<ExportedPack> {
  const inputs: ZipInput[] = [];
  const missing: string[] = [];
  const names = new Map<string, string>();
  const taken = new Set<string>();
  const fresh = (dir: string, name: string) => {
    let out = `${dir}/${name}`;
    const dot = name.lastIndexOf('.');
    for (let n = 2; taken.has(out); n++) out = `${dir}/${dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`}`;
    taken.add(out);
    return out;
  };
  const isFont = new Set(pack.fonts.map((f) => f.file));
  const all = new Set([...pack.fonts.map((f) => f.file), ...packFiles(pack), ...allImages(pack)]);
  for (const file of all) {
    const app = folder === null || isAppFile(file);
    const source = app ? (isAppFile(file) ? file.slice(APP_FILE.length) : file) : `${folder}/${file}`;
    const target = app ? fresh(isFont.has(file) ? 'fonts' : 'images', baseName(source)) : file;
    if (!app) taken.add(target);
    const data = await (app ? fetchApp(source) : files.read(source)).catch(() => null);
    if (!data) {
      missing.push(baseName(source));
      continue;
    }
    names.set(file, target);
    inputs.push({ path: target, data, compress: false });
  }
  const written = mapFiles(pack, (f) => names.get(f) ?? f);
  inputs.unshift({ path: PACK_JSON, data: new Blob([JSON.stringify(written, null, 2)], { type: 'application/json' }), compress: true });
  return { blob: await writeZip(inputs), missing };
}

function allImages(pack: SystemPack): string[] {
  const out: string[] = [];
  const walk = (p: Part) => {
    if (typeof p.image === 'string') out.push(p.image);
    p.children?.forEach(walk);
  };
  pack.components.forEach((c) => walk(c.root));
  return out;
}

async function fetchAppFile(path: string): Promise<Blob | null> {
  const res = await fetch(new URL(path, document.baseURI));
  return res.ok ? res.blob() : null;
}

export type ReadPack =
  | { status: 'notPack' }
  | { status: 'newer'; version: number }
  | { status: 'invalid'; detail: string }
  | {
      status: 'ok';
      pack: SystemPack;
      /** The pack's files, by their path in the pack. */
      files: Map<string, Blob>;
      /** Files left out: not a font or an image (code, SVG, anything else), or a path that steps out. */
      rejected: string[];
      /** Files the pack names that are not there (or were left out): it is drawn without them. */
      missing: string[];
    };

/** Reads a pack's ZIP without writing anything. */
export async function readPackArchive(blob: Blob): Promise<ReadPack> {
  let entries;
  try {
    entries = await readZip(blob);
  } catch (e) {
    if (e instanceof ZipError && (e.code === 'notZip' || e.code === 'corrupt')) return { status: 'notPack' };
    return { status: 'invalid', detail: e instanceof Error ? e.message : String(e) };
  }
  // pack.json at the root, or inside the one folder the ZIP was made from.
  const main = entries.find((e) => e.path === PACK_JSON) ?? (() => {
    const nested = entries.filter((e) => /^[^/]+\/pack\.json$/.test(e.path));
    return nested.length === 1 ? nested[0] : undefined;
  })();
  if (!main) return { status: 'notPack' };
  const prefix = main.path.slice(0, -PACK_JSON.length);
  let doc: unknown;
  try {
    doc = JSON.parse(await (await main.read()).text());
  } catch (e) {
    return { status: 'invalid', detail: e instanceof Error ? e.message : String(e) };
  }
  const loaded = loadSystemPack(doc);
  if (loaded.status === 'newer') return { status: 'newer', version: loaded.version };
  if (loaded.status === 'invalid') return { status: 'invalid', detail: loaded.issues.map((i) => `${i.path}: ${i.message}`).join('; ') };
  const pack = loaded.value;
  const named = new Set(packFiles(pack));
  const fonts = new Set(pack.fonts.map((f) => f.file));
  const files = new Map<string, Blob>();
  const rejected: string[] = [];
  for (const e of entries) {
    if (e === main || !e.path.startsWith(prefix)) continue;
    const rel = e.path.slice(prefix.length);
    if (!safePath(rel)) {
      rejected.push(rel);
      continue;
    }
    let data: Blob;
    try {
      data = await e.read();
    } catch {
      rejected.push(rel);
      continue;
    }
    const kind = sniff(new Uint8Array(await data.slice(0, 16).arrayBuffer()));
    // Only fonts and images; a file the pack names must also be of its kind.
    if (kind === null || (named.has(rel) && kind !== (fonts.has(rel) ? 'font' : 'image'))) {
      rejected.push(rel);
      continue;
    }
    if (named.has(rel)) files.set(rel, data);
  }
  const carried = appFiles();
  const missing = [
    ...[...named].filter((f) => !files.has(f)),
    ...[...new Set([...pack.fonts.map((f) => f.file), ...allImages(pack)])].filter((f) => isAppFile(f) && !carried.has(f)),
  ];
  return { status: 'ok', pack, files, rejected, missing };
}
