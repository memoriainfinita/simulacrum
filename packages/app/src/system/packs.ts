// SPDX-License-Identifier: GPL-3.0-or-later
// System packs the app carries. A project's system that carries no pack of its
// own is the built-in pack with the same folder.
import { isAppFile, loadSystemPack, packFiles, type Component, type LoadResult, type Part, type Project, type SystemPack } from '@simulacrum/core';
import consolaAngular from './consola-angular.json';
import escritorioOscuro from './escritorio-oscuro.json';
import movilClaro from './movil-claro.json';
import movilOscuro from './movil-oscuro.json';

/** Folder name inside systems/ → built-in pack. */
const BUILTIN: Record<string, unknown> = {
  'systems/movil-oscuro': movilOscuro,
  'systems/movil-claro': movilClaro,
  'systems/escritorio-oscuro': escritorioOscuro,
  'systems/consola-angular': consolaAngular,
};

/** Validates a pack document (migrating an older one). */
export function readPack(doc: unknown): LoadResult<SystemPack> {
  return loadSystemPack(doc);
}

const builtinCache = new Map<string, LoadResult<SystemPack>>();

export function builtinPack(path: string): LoadResult<SystemPack> | null {
  const key = path.replace(/\/+$/, '');
  const doc = BUILTIN[key];
  if (doc === undefined) return null;
  const hit = builtinCache.get(key) ?? readPack(doc);
  builtinCache.set(key, hit);
  return hit;
}

export const BUILTIN_PATHS = Object.keys(BUILTIN);

let carried: ReadonlySet<string> | null = null;
/** The files the app carries, as a pack names them (`app:fonts/...`). */
export function appFiles(): ReadonlySet<string> {
  if (carried) return carried;
  const out = new Set<string>();
  for (const path of BUILTIN_PATHS) {
    const r = builtinPack(path);
    if (r?.status !== 'ok') continue;
    for (const f of [...r.value.fonts.map((x) => x.file), ...packFiles(r.value)]) out.add(isAppFile(f) ? f : `app:${f}`);
  }
  carried = out;
  return out;
}

/** The roles the built-in pack of a type has for it: what a pack made for that type is expected to draw. */
export function expectedRoles(type: DeviceType): Component['role'][] {
  const fb = fallbackPack(type);
  return fb ? fb.components.filter((c) => c.deviceTypes.includes(type)).map((c) => c.role) : [];
}

type SystemRef = Project['systems'][number];

/**
 * The pack a system of the project stands for (its own, or the built-in one of
 * its folder), located: its fonts and images point to where they are, `app:`
 * for the files the app carries, `systems/<folder>/...` for the project's.
 * For drawing only; it is never saved.
 */
export function packOfRef(ref: SystemRef | undefined): SystemPack | null {
  if (!ref) return null;
  if (ref.pack) return locate(ref.pack, `${systemFolder(ref)}/`);
  const r = builtinPack(ref.path);
  return r?.status === 'ok' ? locate(r.value, 'app:') : null;
}

const located = new WeakMap<SystemPack, Map<string, SystemPack>>();

/** The same object for the same pack and place, so effects keyed on it do not run again. */
function locate(pack: SystemPack, prefix: string): SystemPack {
  const byPrefix = located.get(pack) ?? new Map<string, SystemPack>();
  located.set(pack, byPrefix);
  const hit = byPrefix.get(prefix);
  if (hit) return hit;
  // A copy of a built-in pack keeps using the app's fonts: those stay where they are.
  const at = (file: string) => (isAppFile(file) ? file : `${prefix}${file}`);
  const part = (p: Part): Part => ({
    ...p,
    ...(typeof p.image === 'string' ? { image: at(p.image) } : {}),
    ...(p.children ? { children: p.children.map(part) } : {}),
  });
  const out: SystemPack = {
    ...pack,
    fonts: pack.fonts.map((f) => ({ ...f, file: at(f.file) })),
    components: pack.components.map((c) => ({ ...c, root: part(c.root) })),
  };
  byPrefix.set(prefix, out);
  return out;
}

type DeviceType = Project['devices'][number]['type'];
const TYPES: readonly DeviceType[] = ['phone', 'tablet', 'pc', 'monitor'];
/** The built-in pack that stands in for a type of device: for a role a pack lacks, or for a pack that is gone. */
const FALLBACK: Record<DeviceType, string> = { phone: 'systems/movil-oscuro', tablet: 'systems/movil-oscuro', pc: 'systems/escritorio-oscuro', monitor: 'systems/escritorio-oscuro' };

function fallbackPack(type: DeviceType): SystemPack | null {
  const r = builtinPack(FALLBACK[type]);
  return r?.status === 'ok' ? locate(r.value, 'app:') : null;
}

type Tokened = { token: string };
const isRef = (x: unknown): x is Tokened => typeof x === 'object' && x !== null && !Array.isArray(x) && 'token' in x;

/** A part whose token references point to the stand-in's tokens, copied into the pack under a prefix. */
function retoken(part: Part, prefix: string): Part {
  const value = (x: unknown): unknown => {
    if (isRef(x)) {
      const [group, role] = x.token.split('.') as [string, string];
      return { token: `${group}.${prefix}${role}` };
    }
    return Array.isArray(x) ? x.map(value) : x;
  };
  const style = (s: Part['style']) => (s ? (Object.fromEntries(Object.entries(s).map(([k, x]) => [k, value(x)])) as Part['style']) : s);
  const out: Part = { ...part };
  if (part.style) out.style = style(part.style)!;
  if (part.states) out.states = Object.fromEntries(Object.entries(part.states).map(([k, s]) => [k, style(s)])) as NonNullable<Part['states']>;
  if (part.children) out.children = part.children.map((c) => retoken(c, prefix));
  return out;
}

const completed = new WeakMap<SystemPack, SystemPack>();

/**
 * The pack as a device draws it: for each role and type of device it has no
 * component for, the component of the built-in pack of that type, drawn with
 * that pack's own colours, typography and shapes (copied in under a prefix).
 * For drawing only; the Sistema panel shows the pack as it is.
 */
export function withFallbacks(pack: SystemPack): SystemPack {
  const hit = completed.get(pack);
  if (hit) return hit;
  const components = [...pack.components];
  const tokens = { ...pack.tokens, color: { ...pack.tokens.color }, typography: { ...pack.tokens.typography }, shape: { ...pack.tokens.shape } };
  if (pack.tokens.otherColor) tokens.otherColor = { ...pack.tokens.otherColor };
  const fonts = [...pack.fonts];
  const added = new Map<string, Component>();
  const used = new Set<SystemPack>();
  for (const type of TYPES) {
    const fb = fallbackPack(type);
    if (!fb || fb.id === pack.id) continue;
    const prefix = `fb-${fb.id}-`;
    for (const c of fb.components) {
      if (!c.deviceTypes.includes(type) || pack.components.some((own) => own.role === c.role && own.deviceTypes.includes(type))) continue;
      const key = `${fb.id}\n${c.role}`;
      const have = added.get(key);
      if (have) {
        have.deviceTypes = [...have.deviceTypes, type];
        continue;
      }
      const copy: Component = { ...c, id: `${prefix}${c.id}`, deviceTypes: [type], root: retoken(c.root, prefix) };
      added.set(key, copy);
      components.push(copy);
      used.add(fb);
    }
  }
  for (const fb of used) {
    const prefix = `fb-${fb.id}-`;
    const put = (to: Record<string, string>, from: Record<string, string>) => Object.entries(from).forEach(([k, x]) => (to[`${prefix}${k}`] = x));
    put(tokens.color as Record<string, string>, fb.tokens.color as Record<string, string>);
    // The other theme of the device's pack keeps the stand-in's colours of the same theme, if it has them.
    if (tokens.otherColor) put(tokens.otherColor as Record<string, string>, ((fb.tokens.theme ?? 'dark') === (pack.tokens.theme ?? 'dark') ? fb.tokens.otherColor : fb.tokens.color) ?? (fb.tokens.color as Record<string, string>));
    put(tokens.typography, fb.tokens.typography);
    put(tokens.shape, fb.tokens.shape);
    for (const f of fb.fonts) if (!fonts.some((x) => x.file === f.file)) fonts.push(f);
  }
  const out = used.size === 0 ? pack : { ...pack, tokens, fonts, components };
  completed.set(pack, out);
  return out;
}

/** A reference to the built-in pack that stands in for a type of device, to send in its place. */
export function fallbackRef(type: DeviceType): SystemRef | null {
  const pack = fallbackPack(type);
  return pack ? { id: pack.id, name: pack.name, path: FALLBACK[type] } : null;
}

/** The pack a device of the project draws with; a pack that is gone is the built-in one of the device's type. */
export function packOf(project: Pick<Project, 'systems'>, systemId: string, type?: DeviceType): SystemPack | null {
  const ref = project.systems.find((s) => s.id === systemId);
  const pack = packOfRef(ref);
  if (pack) return ref?.subsets ? withSubsets(withFallbacks(pack), ref.subsets) : withFallbacks(pack);
  return type ? fallbackPack(type) : null;
}

const cut = new WeakMap<SystemPack, WeakMap<object, SystemPack>>();

/** On a device: each font the part names a cut of is read from that file, among those it was sent. */
function withSubsets(pack: SystemPack, subsets: Readonly<Record<string, string>>): SystemPack {
  const bySubsets = cut.get(pack) ?? new WeakMap<object, SystemPack>();
  cut.set(pack, bySubsets);
  const hit = bySubsets.get(subsets);
  if (hit) return hit;
  const out = { ...pack, fonts: pack.fonts.map((f) => (subsets[f.file] ? { ...f, file: subsets[f.file]! } : f)) };
  bySubsets.set(subsets, out);
  return out;
}

/** Folder of a system, without a trailing slash: `systems/<folder>`. */
export const systemFolder = (ref: Pick<SystemRef, 'path'>) => ref.path.replace(/\/+$/, '');

/** Files of a system's own pack, from the project's root (`systems/<folder>/fonts/...`). */
export function systemFiles(ref: SystemRef): string[] {
  return ref.pack ? packFiles(ref.pack).map((f) => `${systemFolder(ref)}/${f}`) : [];
}
