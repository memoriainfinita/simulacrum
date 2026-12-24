// SPDX-License-Identifier: GPL-3.0-or-later
// What the Sistema panel lists (board I): the packs the project carries and
// the built-in ones it does not use yet, with how many devices use each, and
// the copy that "Duplicar para editar" makes. A copy of a built-in pack keeps
// pointing to the app's fonts (`app:`); a copy of the project's own pack
// carries its files, copied to the new folder.
import { APP_FILE, create, isAppFile, packFiles, packName, replacePack, uniqueName, type ComponentRole, type Device, type EditResult, type IdSource, type Part, type Project, type SystemPack } from '@simulacrum/core';
import { missingScripts } from '../system/fonts.ts';
import { BUILTIN_PATHS, builtinPack, expectedRoles, packOfRef, systemFolder } from '../system/packs.ts';
import type { MediaStore } from '../ports/mediaFiles.ts';
import { lang } from '../i18n.ts';

/**
 * The name a system shows: a built-in pack's in the interface's language
 * (the name the project keeps for it is only a record); an own pack's, the
 * one the project gave it.
 */
export const shownName = (ref: Pick<SystemRef, 'name' | 'pack'>, builtIn: SystemPack | null, locale: string = lang): string =>
  !ref.pack && builtIn ? packName(builtIn, locale) : ref.name;

type SystemRef = Project['systems'][number];

export interface PackEntry {
  /** The system's id, or `builtin:<folder>` for a built-in pack the project does not use yet. */
  key: string;
  name: string;
  ref: SystemRef | null;
  /** The pack as written (paths relative to its folder). */
  pack: SystemPack;
  /** The pack located, to draw it. */
  located: SystemPack;
  /** The project's own: its tokens and data can be changed. */
  editable: boolean;
  /** Devices of the project that use it. */
  uses: number;
}

const BUILTIN_KEY = 'builtin:';

/** The project's systems in their order, then the built-in packs it does not use. */
export function packEntries(project: Project): PackEntry[] {
  const out: PackEntry[] = [];
  for (const ref of project.systems) {
    const own = ref.pack;
    const built = own ? null : builtinPack(ref.path);
    const pack = own ?? (built?.status === 'ok' ? built.value : null);
    const located = packOfRef(ref);
    if (!pack || !located) continue;
    out.push({ key: ref.id, name: shownName(ref, own ? null : pack), ref, pack, located, editable: own !== undefined, uses: project.devices.filter((d) => d.profile.systemId === ref.id).length });
  }
  const usedPaths = new Set(project.systems.filter((s) => !s.pack).map(systemFolder));
  for (const path of BUILTIN_PATHS) {
    if (usedPaths.has(path)) continue;
    const r = builtinPack(path);
    if (r?.status !== 'ok') continue;
    const located = packOfRef({ id: '', name: r.value.name, path });
    if (located) out.push({ key: `${BUILTIN_KEY}${path}`, name: packName(r.value, lang), ref: null, pack: r.value, located, editable: false, uses: 0 });
  }
  return out;
}

export const entryOf = (project: Project, key: string): PackEntry | null => packEntries(project).find((e) => e.key === key) ?? null;

/** A pack a device can use: one of the project's, or a built-in one it does not refer to yet (`ref` joins the project with it). */
export interface SystemChoice {
  id: string;
  name: string;
  types: readonly Device['type'][];
  ref?: SystemRef;
}

/** The packs a device can draw with, the project's first, each with the types it is made for. */
export function systemChoices(project: Pick<Project, 'systems'>): SystemChoice[] {
  const out: SystemChoice[] = [];
  for (const ref of project.systems) {
    const pack = ref.pack ?? (() => {
      const r = builtinPack(ref.path);
      return r?.status === 'ok' ? r.value : null;
    })();
    out.push({ id: ref.id, name: shownName(ref, ref.pack ? null : pack), types: pack?.deviceTypes ?? [] });
  }
  const usedPaths = new Set(project.systems.filter((s) => !s.pack).map(systemFolder));
  const taken = new Set(project.systems.map((s) => s.id));
  for (const path of BUILTIN_PATHS) {
    if (usedPaths.has(path)) continue;
    const r = builtinPack(path);
    if (r?.status !== 'ok') continue;
    const base = `sys-${path.split('/').pop()}`;
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    out.push({ id, name: packName(r.value, lang), types: r.value.deviceTypes, ref: { id, name: r.value.name, path } });
  }
  return out;
}

/** The pack a new device of a type starts with: the first made for that type. */
export const choiceFor = (choices: readonly SystemChoice[], type: Device['type']): SystemChoice | undefined => choices.find((c) => c.types.includes(type)) ?? choices[0];

/** Every component role, in the order of board I. */
export const ROLE_ORDER: readonly ComponentRole[] = ['statusBar', 'navigation', 'appIcon', 'notification', 'dialog', 'keyboard', 'call', 'lockScreen', 'window', 'taskbar', 'menu', 'desktop', 'cursor'];

export type TypeFilter = 'all' | 'handheld' | 'desktop';

const HANDHELD: readonly Device['type'][] = ['phone', 'tablet'];
const DESKTOP: readonly Device['type'][] = ['pc', 'monitor'];

/** The pack's components in role order, kept to the type filter (board M3). */
export function componentsOf(pack: SystemPack, filter: TypeFilter): SystemPack['components'] {
  const keep = filter === 'all' ? null : filter === 'handheld' ? HANDHELD : DESKTOP;
  return [...pack.components]
    .filter((c) => !keep || c.deviceTypes.some((d) => keep.includes(d)))
    .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
}

/** States a component is drawn in: "Encima" only for one that declares PC. */
export function statesOf(component: Pick<SystemPack['components'][number], 'deviceTypes'>): ('rest' | 'hover' | 'pressed' | 'dismissed')[] {
  return component.deviceTypes.includes('pc') ? ['rest', 'hover', 'pressed', 'dismissed'] : ['rest', 'pressed', 'dismissed'];
}

/** A folder name under systems/ that neither the project nor the app uses. */
export function freeFolder(project: Project, name: string): string {
  const base = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'paquete';
  const taken = new Set([...project.systems.map(systemFolder), ...BUILTIN_PATHS]);
  let path = `systems/${base}`;
  for (let n = 2; taken.has(path); n++) path = `systems/${base}-${n}`;
  return path;
}

function mapFiles(pack: SystemPack, to: (file: string) => string): SystemPack {
  const part = (p: Part): Part => ({
    ...p,
    ...(typeof p.image === 'string' ? { image: to(p.image) } : {}),
    ...(p.children ? { children: p.children.map(part) } : {}),
  });
  return { ...pack, fonts: pack.fonts.map((f) => ({ ...f, file: to(f.file) })), components: pack.components.map((c) => ({ ...c, root: part(c.root) })) };
}

export interface Copy {
  ref: SystemRef;
  /** Files to copy into the project: from → to, both from its root. */
  files: [string, string][];
}

/** The system a "Duplicar para editar" adds: a pack of the project's own, named "<name> (copia)" or the like. */
export function copyOf(project: Project, entry: PackEntry, copyName: string, ids: IdSource): Copy {
  const name = uniqueName(copyName, project.systems.map((s) => s.name));
  const path = freeFolder(project, name);
  const id = ids.next();
  // A built-in pack's files are the app's: the copy names them so. An own pack's are copied along.
  const pack = entry.ref?.pack ? entry.ref.pack : mapFiles(entry.pack, (f) => (isAppFile(f) ? f : `${APP_FILE}${f}`));
  const from = entry.ref ? systemFolder(entry.ref) : null;
  const files: [string, string][] = from && entry.ref?.pack ? packFiles(entry.ref.pack).map((f) => [`${from}/${f}`, `${path}/${f}`]) : [];
  // The copy is the project's own, named by it: the built-in pack's names in other languages do not go along.
  const { localizedNames: _, ...rest } = pack;
  return { ref: { id, name, path, pack: { ...rest, id: ids.next(), name } }, files };
}

/** Copies the files, then adds the system: one step of the history. */
export async function duplicatePack(project: Project, copy: Copy, files: Pick<MediaStore, 'read' | 'write' | 'has'>): Promise<EditResult> {
  for (const [from, to] of copy.files) {
    if (await files.has(to)) continue;
    const file = await files.read(from);
    if (file) await files.write(to, file);
  }
  return create(project, { kind: 'project' }, 'system', copy.ref);
}

/** What an imported pack lacks or leaves open (board AG): shown before importing. */
export interface PackWarnings {
  /** Per type the pack is made for, the roles it has no component for: the built-in pack of the type draws them. */
  missingRoles: { type: Device['type']; roles: ComponentRole[] }[];
  /** Fonts with no licence declared. */
  unlicensed: string[];
  /** Languages of the project's scenes and devices that no font of the pack writes. */
  uncovered: string[];
}

export function packWarnings(pack: SystemPack, project: Pick<Project, 'scenes'>): PackWarnings {
  const missingRoles = pack.deviceTypes
    .map((type) => ({ type, roles: expectedRoles(type).filter((r) => !pack.components.some((c) => c.role === r && c.deviceTypes.includes(type))) }))
    .filter((x) => x.roles.length > 0);
  const locales = new Set(project.scenes.flatMap((s) => [s.locale, ...s.participants.map((p) => p.locale).filter((l): l is string => l !== undefined)]));
  return {
    missingRoles,
    unlicensed: pack.fonts.filter((f) => !f.license).map((f) => f.family),
    uncovered: [...locales].filter((l) => missingScripts(pack, l).length > 0),
  };
}

/** An own pack of the project with this name: "Reemplazar el existente" can take its place. */
export const sameName = (project: Project, name: string): SystemRef | null => project.systems.find((s) => s.pack && s.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null;

/**
 * Writes an imported pack's files into a new folder of the project and adds
 * it as a pack of its own, or puts it in place of `replace` (same id, name
 * and devices). The pack gets an id of its own, so its fonts are registered
 * afresh. Resolves with the edit and the system's id.
 */
export async function importPack(
  project: Project,
  pack: SystemPack,
  carried: ReadonlyMap<string, Blob>,
  replace: SystemRef | null,
  ids: IdSource,
  files: Pick<MediaStore, 'write'>,
): Promise<{ result: EditResult; id: string }> {
  const name = replace ? replace.name : uniqueName(pack.name, project.systems.map((s) => s.name));
  const path = freeFolder(project, name);
  for (const [file, data] of carried) await files.write(`${path}/${file}`, data);
  const own: SystemPack = { ...pack, id: ids.next(), name };
  if (replace) return { result: replacePack(project, replace.id, own, path), id: replace.id };
  const id = ids.next();
  return { result: create(project, { kind: 'project' }, 'system', { id, name, path, pack: own }), id };
}
