// SPDX-License-Identifier: GPL-3.0-or-later
// What the Media and Variables panels show (boards P and Q), worked out from
// the project without the DOM: how many times each medium is used, where each
// use is, in words, and sizes in bytes.
import { getAt, systemVariableDefs, usages, type Media, type Project, type Scene, type Usage, type VariableDef } from '@simulacrum/core';
import type { Texts } from '../i18n.ts';
import { elementLabel } from './words.ts';

const MEDIA_KEYS = ['mediaId', 'iconMediaId', 'backgroundMediaId', 'imageMediaId'];

/** 612 KB, 17,9 MB: binary units, as the file explorer shows them. */
export function formatBytes(bytes: number, locale?: string): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  const digits = u === 0 || n >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n)} ${units[u]}`;
}

/** Uses of every medium in one pass, and in how many scenes: the trash is not counted. */
export function mediaUseCounts(project: Project): Map<string, { count: number; scenes: Set<string> }> {
  const out = new Map<string, { count: number; scenes: Set<string> }>();
  const add = (id: string, sceneId: string | null) => {
    const e = out.get(id) ?? { count: 0, scenes: new Set<string>() };
    e.count++;
    if (sceneId !== null) e.scenes.add(sceneId);
    out.set(id, e);
  };
  const walk = (node: unknown, sceneId: string | null) => {
    if (Array.isArray(node)) node.forEach((x) => walk(x, sceneId));
    else if (node && typeof node === 'object') {
      for (const [k, x] of Object.entries(node)) {
        if (MEDIA_KEYS.includes(k) && typeof x === 'string') add(x, sceneId);
        else walk(x, sceneId);
      }
    }
  };
  walk(project.devices, null);
  for (const s of project.scenes) walk(s, s.id);
  return out;
}

export type MediaFilter = 'all' | Media['kind'] | 'unused';

export function filterMedia(media: readonly Media[], filter: MediaFilter, query: string, uses: Map<string, unknown>): Media[] {
  const q = query.trim().toLocaleLowerCase();
  return media.filter((m) => (filter === 'all' || (filter === 'unused' ? !uses.has(m.id) : m.kind === filter)) && (q === '' || m.name.toLocaleLowerCase().includes(q)));
}

/** One place where something is used, in words, and the screen to go to when it is in the scene being edited. */
export interface Place {
  text: string;
  sceneId?: string;
  deviceId?: string;
  screenId?: string;
}

/**
 * Uses read as places: scene (when `withScene`), device, screen and element.
 * Several uses in one place count once.
 */
export function describePlaces(project: Project, list: readonly Usage[], w: Texts, withScene: boolean): Place[] {
  const out = new Map<string, Place>();
  for (const u of list) {
    const parts: string[] = [];
    const place: Omit<Place, 'text'> = {};
    const scene = project.scenes.find((s) => s.id === u.sceneId);
    if (u.path[0] === 'devices') {
      const device = project.devices[u.path[1] as number];
      parts.push(device?.name ?? '', w.usageTracking);
    } else {
      if (scene && withScene) parts.push(scene.name);
      if (u.deviceId !== undefined) parts.push(project.devices.find((d) => d.id === u.deviceId)?.name ?? u.deviceId);
      const participant = scene?.participants.find((p) => p.deviceId === u.deviceId);
      const screen = participant?.screens.find((s) => s.id === u.screenId);
      if (screen) {
        parts.push(screen.name);
        place.sceneId = scene!.id;
        place.deviceId = u.deviceId!;
        place.screenId = screen.id;
      } else if (u.deviceId !== undefined && u.path.includes('participants')) parts.push(w.usageDevice);
      const element = screen?.elements.find((e) => e.id === u.elementId);
      if (element) parts.push(elementLabel(element) || element.id);
      else if (u.field === 'backgroundMediaId') parts.push(w.usageBackground);
      const t = u.path.indexOf('takes');
      if (t >= 0) {
        const take = scene?.takes[u.path[t + 1] as number];
        parts.push(w.usageTake(take?.name ?? ''));
      }
      if (u.field === 'initial') parts.push(w.usageInitial);
    }
    const text = parts.filter((p) => p !== '').join(' · ');
    if (!out.has(text)) out.set(text, { ...place, text });
  }
  return [...out.values()];
}

/** A message's uses: where it is sent and where it is received (rules and conversation arrivals). */
export function messagePlaces(project: Project, scene: Scene, messageId: string): { sent: Usage[]; received: Usage[] } {
  const list = usages(project, { kind: 'message', sceneId: scene.id, id: messageId });
  const sent: Usage[] = [];
  const received: Usage[] = [];
  for (const u of list) {
    const o = getAt(project, u.path) as { type?: string } | undefined;
    (o?.type === 'sendMessage' ? sent : received).push(u);
  }
  return { sent, received };
}

/** A row of the variables table: the scene's own, then battery, signal and wifi. */
export interface VariableRow {
  def: VariableDef;
  system: boolean;
  uses: number;
}

export function variableRows(project: Project, scene: Scene): VariableRow[] {
  const row = (def: VariableDef, system: boolean): VariableRow => ({ def, system, uses: usages(project, { kind: 'variable', sceneId: scene.id, id: def.id }).length });
  return [...scene.variables.map((d) => row(d, false)), ...systemVariableDefs(scene.fiction).map((d) => row(d, true))];
}

export function valueText(def: VariableDef, w: Texts): string {
  if (typeof def.initial === 'boolean') return def.initial ? w.yes : w.no;
  return String(def.initial);
}

/** Devices whose rules listen to a command. */
export function commandDevices(project: Project, scene: Scene, commandId: string): string[] {
  const ids = new Set(usages(project, { kind: 'command', sceneId: scene.id, id: commandId }).map((u) => u.deviceId).filter((x): x is string => x !== undefined));
  return [...ids].map((id) => project.devices.find((d) => d.id === id)?.name ?? id);
}

/** A name not used yet among these: "variable", "variable (2)"... */
export function freshName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} (${n})`)) return `${base} (${n})`;
}
