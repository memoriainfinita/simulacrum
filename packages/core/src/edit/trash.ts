// SPDX-License-Identifier: GPL-3.0-or-later
// Project trash (board BC). What is deleted whole goes here: scenes, screens,
// devices (with their flow in every scene), media, system packs and takes
// (with their input logs, which the host keeps by take id). Deleting
// is a history step, so undo puts it back in place. Restoring says first what
// else it needs from the trash and which names clash; deleting for good is
// not a history step and cuts the history (cutForPurge).
import type { Device, Media, Participant, Project, Scene, Screen, Take } from '../model/schema.ts';
import { notice } from '../notice.ts';
import type { IdSource } from '../ports.ts';
import type { EditResult } from './history.ts';
import { uniqueName } from './names.ts';
import { done, invalid, renewIds } from './ops.ts';
import { locate, type Ref } from './refs.ts';
import { Tx, type Path } from './tx.ts';

export type TrashKind = 'scene' | 'screen' | 'device' | 'media' | 'system' | 'flow' | 'take';
export type TrashRef = Extract<Ref, { kind: TrashKind }> | { kind: 'take'; sceneId: string; id: string };

/** A device's flow taken out of one scene ("Quitar de esta escena"); the device stays in the project. */
export interface TrashedFlow {
  /** The device's name when it was taken out, to list the entry. */
  name: string;
  participant: Participant;
}
type SystemRef = Project['systems'][number];
export type TrashEntry = Project['trash'][number];

/** A device goes with its flow in every scene it takes part in. */
export interface TrashedDevice {
  device: Device;
  participants: { sceneId: string; participant: Participant }[];
}

const MEDIA_KEYS = ['mediaId', 'iconMediaId', 'backgroundMediaId', 'imageMediaId'];

function collect(node: unknown, keys: readonly string[], out: Set<string>): Set<string> {
  if (Array.isArray(node)) node.forEach((x) => collect(x, keys, out));
  else if (node && typeof node === 'object') {
    for (const [k, x] of Object.entries(node)) {
      if (keys.includes(k) && typeof x === 'string') out.add(x);
      collect(x, keys, out);
    }
  }
  return out;
}

const nameOfEntry = (e: TrashEntry): string => {
  const item = e.item as { name?: string; device?: Device };
  return e.kind === 'device' ? item.device!.name : (item.name ?? '');
};

const idOfEntry = (e: TrashEntry): string =>
  e.kind === 'device' ? (e.item as TrashedDevice).device.id : e.kind === 'flow' ? (e.item as TrashedFlow).participant.deviceId : (e.item as { id: string }).id;

/** "Quitar de esta escena": the device's flow in one scene goes to the trash, the device stays. */
export function removeFromScene(project: Project, sceneId: string, deviceId: string, entryId: string, deletedAt: string): EditResult {
  const s = project.scenes.findIndex((x) => x.id === sceneId);
  const p = s < 0 ? -1 : project.scenes[s]!.participants.findIndex((x) => x.deviceId === deviceId);
  if (p < 0) return { status: 'refused', notice: notice('notFound', { kind: 'participant', id: `${sceneId}/${deviceId}` }) };
  const name = project.devices.find((d) => d.id === deviceId)?.name ?? '';
  const tx = new Tx(project);
  tx.remove(['scenes', s, 'participants'], p);
  tx.push(['trash'], { id: entryId, kind: 'flow', deletedAt, origin: { sceneId, deviceId }, item: { name, participant: project.scenes[s]!.participants[p]! } satisfies TrashedFlow });
  return done(tx, { code: 'removeFromScene', params: { kind: 'participant', id: deviceId, name } });
}

/** Deletes to the trash. The start screen of a flow cannot go until another one is chosen. */
export function moveToTrash(project: Project, ref: TrashRef, entryId: string, deletedAt: string): EditResult {
  const at = locate(project, ref);
  if (!at) return { status: 'refused', notice: notice('notFound', { kind: ref.kind, id: idOfRef(ref) }) };
  if (ref.kind === 'scene' && project.scenes.length === 1) return { status: 'refused', notice: notice('lastScene', { sceneId: ref.sceneId }) };
  const tx = new Tx(project);
  const origin: TrashEntry['origin'] = {};
  let item: unknown = at.item;

  if (ref.kind === 'screen') {
    const participant = locate(project, { kind: 'participant', sceneId: ref.sceneId, deviceId: ref.deviceId })!;
    if ((participant.item as unknown as Participant).startScreenId === ref.screenId) {
      return { status: 'refused', notice: notice('startScreenInUse', { sceneId: ref.sceneId, deviceId: ref.deviceId, screenId: ref.screenId }) };
    }
    origin.sceneId = ref.sceneId;
    origin.deviceId = ref.deviceId;
  }
  if (ref.kind === 'take') origin.sceneId = ref.sceneId;
  if (ref.kind === 'device') {
    const participants: TrashedDevice['participants'] = [];
    project.scenes.forEach((scene, s) => {
      const p = scene.participants.findIndex((x) => x.deviceId === ref.deviceId);
      if (p < 0) return;
      participants.push({ sceneId: scene.id, participant: scene.participants[p]! });
      tx.remove(['scenes', s, 'participants'], p);
    });
    item = { device: at.item as unknown as Device, participants } satisfies TrashedDevice;
  }
  tx.remove(at.list, at.index);
  tx.push(['trash'], { id: entryId, kind: ref.kind, deletedAt, origin, item });
  return done(tx, { code: 'trash', params: { kind: ref.kind, id: idOfRef(ref), name: (at.item.name as string | undefined) ?? '' } });
}

function idOfRef(ref: TrashRef): string {
  switch (ref.kind) {
    case 'scene':
      return ref.sceneId;
    case 'device':
      return ref.deviceId;
    case 'media':
      return ref.mediaId;
    case 'system':
      return ref.systemId;
    case 'screen':
      return ref.screenId;
    case 'take':
      return ref.id;
  }
}

export interface RestorePlan {
  entryId: string;
  kind: TrashKind;
  name: string;
  /** Other trash entries this one uses (media, pack, its device or scene): offered already ticked. */
  requires: string[];
  /** Another item already has this name: restored as `suggestedName` unless renamed. */
  nameTaken: boolean;
  suggestedName: string;
  /** A screen whose device is not in its scene, even restoring what it requires: ask for another device. */
  needsTarget: boolean;
}

/** What restoring these entries involves, for the dialog of board BC. */
export function planRestore(project: Project, entryIds: readonly string[]): RestorePlan[] {
  const byItemId = (kind: TrashKind, id: string) => project.trash.find((e) => e.kind === kind && idOfEntry(e) === id);
  const present = {
    media: new Set(project.media.map((m) => m.id)),
    system: new Set(project.systems.map((s) => s.id)),
  };
  return entryIds.flatMap((entryId) => {
    const entry = project.trash.find((e) => e.id === entryId);
    if (!entry) return [];
    const requires = new Set<string>();
    const need = (kind: 'media' | 'system', id: string) => {
      if (present[kind].has(id)) return;
      const found = byItemId(kind, id);
      if (found) requires.add(found.id);
    };
    for (const id of collect(entry.item, MEDIA_KEYS, new Set())) need('media', id);
    for (const id of collect(entry.item, ['systemId'], new Set())) need('system', id);

    let siblings: string[] = [];
    let needsTarget = false;
    if (entry.kind === 'screen') {
      const { sceneId, deviceId } = entry.origin;
      const scene = project.scenes.find((s) => s.id === sceneId);
      const sceneEntry = scene ? undefined : byItemId('scene', sceneId!);
      const deviceEntry = byItemId('device', deviceId!);
      if (sceneEntry) requires.add(sceneEntry.id);
      if (deviceEntry) requires.add(deviceEntry.id);
      const participant =
        scene?.participants.find((p) => p.deviceId === deviceId) ??
        (sceneEntry ? (sceneEntry.item as Scene).participants.find((p) => p.deviceId === deviceId) : undefined) ??
        (deviceEntry ? (deviceEntry.item as TrashedDevice).participants.find((p) => p.sceneId === sceneId)?.participant : undefined);
      needsTarget = !participant;
      siblings = participant?.screens.map((s) => s.name) ?? [];
    } else if (entry.kind === 'flow') {
      const { sceneId, deviceId } = entry.origin;
      if (!project.scenes.some((s) => s.id === sceneId)) {
        const sceneEntry = byItemId('scene', sceneId!);
        if (sceneEntry) requires.add(sceneEntry.id);
      }
      if (!project.devices.some((d) => d.id === deviceId)) {
        const deviceEntry = byItemId('device', deviceId!);
        if (deviceEntry) requires.add(deviceEntry.id);
      }
    } else if (entry.kind === 'take') {
      const sceneId = entry.origin.sceneId!;
      const scene = project.scenes.find((s) => s.id === sceneId);
      const sceneEntry = scene ? undefined : byItemId('scene', sceneId);
      if (sceneEntry) requires.add(sceneEntry.id);
      siblings = (scene ?? (sceneEntry?.item as Scene | undefined))?.takes.map((t) => t.name) ?? [];
    } else if (entry.kind === 'scene') {
      siblings = project.scenes.map((s) => s.name);
      // A participant needs its device: without it the scene does not run on that device.
      for (const p of (entry.item as Scene).participants) {
        if (project.devices.some((d) => d.id === p.deviceId)) continue;
        const deviceEntry = byItemId('device', p.deviceId);
        if (deviceEntry) requires.add(deviceEntry.id);
      }
    }
    else if (entry.kind === 'device') siblings = project.devices.map((d) => d.name);
    else if (entry.kind === 'media') siblings = project.media.map((m) => m.name);
    else siblings = project.systems.map((s) => s.name);

    const name = nameOfEntry(entry);
    const suggestedName = uniqueName(name, siblings);
    return [{ entryId, kind: entry.kind, name, requires: [...requires], nameTaken: suggestedName !== name, suggestedName, needsTarget }];
  });
}

export interface RestoreChoice {
  entryId: string;
  /** Name to restore with; by default the same one, or "(2)" when it is taken. */
  name?: string;
  /** Screens only: the flow to put it in when its own device is not in the scene. */
  target?: { sceneId: string; deviceId: string };
}

const ORDER: readonly TrashKind[] = ['system', 'media', 'device', 'scene', 'flow', 'screen', 'take'];

/** Restores the chosen entries in one history step. Packs and media go first, screens last. */
export function restore(project: Project, choices: readonly RestoreChoice[], ids: IdSource): EditResult {
  const entries = choices.map((c) => ({ choice: c, entry: project.trash.find((e) => e.id === c.entryId) }));
  const missing = entries.find((x) => !x.entry);
  if (missing) return { status: 'refused', notice: notice('notFound', { kind: 'trash', id: missing.choice.entryId }) };
  entries.sort((a, b) => ORDER.indexOf(a.entry!.kind) - ORDER.indexOf(b.entry!.kind));

  const tx = new Tx(project);
  const names: string[] = [];
  const named = <T extends { name: string }>(item: T, choice: RestoreChoice, taken: string[]): T => ({ ...item, name: choice.name ?? uniqueName(item.name, taken) });

  for (const { choice, entry } of entries) {
    const p = tx.value;
    // Read again: a device restored earlier in this batch may have put its flow into a scene still in the trash.
    const e = p.trash.find((x) => x.id === entry!.id)!;
    // Trash items are not checked on load (the entry holds any kind): check before putting one back.
    const bad = checkEntry(e);
    if (bad) return bad;
    switch (e.kind) {
      case 'system': {
        const item = named(e.item as SystemRef, choice, p.systems.map((x) => x.name));
        tx.push(['systems'], item);
        names.push(item.name);
        break;
      }
      case 'media': {
        const item = named(e.item as Media, choice, p.media.map((x) => x.name));
        tx.push(['media'], item);
        names.push(item.name);
        break;
      }
      case 'device': {
        const trashed = e.item as TrashedDevice;
        const device = named(trashed.device, choice, p.devices.map((x) => x.name));
        tx.push(['devices'], device);
        names.push(device.name);
        for (const { sceneId, participant } of trashed.participants) {
          const target = participantsPath(tx.value, sceneId);
          if (target && !tx.get<Participant[]>(target).some((x) => x.deviceId === device.id)) tx.push(target, participant);
        }
        break;
      }
      case 'scene': {
        const item = named(e.item as Scene, choice, p.scenes.map((x) => x.name));
        tx.push(['scenes'], item);
        names.push(item.name);
        break;
      }
      case 'flow': {
        const { participant } = e.item as TrashedFlow;
        const sceneId = e.origin.sceneId!;
        const target = participantsPath(tx.value, sceneId);
        if (!target) return { status: 'refused', notice: notice('notFound', { kind: 'scene', id: sceneId }) };
        if (tx.get<Participant[]>(target).some((x) => x.deviceId === participant.deviceId)) {
          return { status: 'refused', notice: notice('alreadyInScene', { sceneId, deviceId: participant.deviceId }) };
        }
        tx.push(target, participant);
        names.push((e.item as TrashedFlow).name);
        break;
      }
      case 'screen': {
        const where = choice.target ?? { sceneId: e.origin.sceneId!, deviceId: e.origin.deviceId! };
        const at = locate(tx.value, { kind: 'participant', ...where });
        if (!at) return { status: 'refused', notice: notice('restoreNeedsTarget', { entryId: e.id, sceneId: where.sceneId, deviceId: where.deviceId }) };
        const participant = at.item as unknown as Participant;
        let screen = e.item as Screen;
        // Ids are unique per flow: in another device's flow they may clash.
        const used = new Set(participant.screens.flatMap((s) => [s.id, ...s.elements.map((x) => x.id), ...s.rules.map((r) => r.id)]));
        if ([screen.id, ...screen.elements.map((x) => x.id), ...screen.rules.map((r) => r.id)].some((id) => used.has(id))) screen = renewIds(screen, ids);
        screen = named(screen, choice, participant.screens.map((s) => s.name));
        tx.push([...at.list, at.index, 'screens'], screen);
        names.push(screen.name);
        break;
      }
      case 'take': {
        const sceneId = e.origin.sceneId!;
        const target = takesPath(tx.value, sceneId);
        if (!target) return { status: 'refused', notice: notice('notFound', { kind: 'scene', id: sceneId }) };
        const takes = tx.get<Take[]>(target);
        const take = e.item as Take;
        if (takes.some((t) => t.id === take.id)) return { status: 'refused', notice: notice('duplicateId', { kind: 'take', id: take.id }) };
        const item = named(take, choice, takes.map((t) => t.name));
        tx.push(target, item);
        names.push(item.name);
        break;
      }
    }
    const index = tx.get<TrashEntry[]>(['trash']).findIndex((x) => x.id === e.id);
    tx.remove(['trash'], index);
  }
  return done(tx, { code: 'restore', params: { count: entries.length, names: names.join(', ') } });
}

function checkEntry(e: TrashEntry): EditResult | null {
  if (e.kind === 'flow') return invalid('participant', (e.item as Partial<TrashedFlow> | null)?.participant);
  if (e.kind !== 'device') return invalid(e.kind, e.item);
  const item = e.item as Partial<TrashedDevice>;
  if (!Array.isArray(item.participants)) return invalid('device', undefined);
  return invalid('device', item.device) ?? item.participants.map((x) => invalid('participant', x?.participant)).find((x) => x !== null) ?? null;
}

/** Where the participants of a scene are: in the project, or inside its trash entry. */
function participantsPath(project: Project, sceneId: string): Path | null {
  const s = project.scenes.findIndex((x) => x.id === sceneId);
  if (s >= 0) return ['scenes', s, 'participants'];
  const t = project.trash.findIndex((e) => e.kind === 'scene' && (e.item as Scene).id === sceneId);
  return t >= 0 ? ['trash', t, 'item', 'participants'] : null;
}

/** Where the takes of a scene are: in the project, or inside its trash entry. */
function takesPath(project: Project, sceneId: string): Path | null {
  const s = project.scenes.findIndex((x) => x.id === sceneId);
  if (s >= 0) return ['scenes', s, 'takes'];
  const t = project.trash.findIndex((e) => e.kind === 'scene' && (e.item as Scene).id === sceneId);
  return t >= 0 ? ['trash', t, 'item', 'takes'] : null;
}

/** Takes whose input logs an entry holds: the host keeps logs by take id and deletes them on purge. */
export function takeIdsOf(entry: TrashEntry): string[] {
  if (entry.kind === 'take') return [(entry.item as Take).id];
  if (entry.kind === 'scene') return (entry.item as Scene).takes.map((t) => t.id);
  return [];
}

/** Files inside the archive that an entry holds: media, the pack folder, a scene's take logs. */
export function filesOf(entry: TrashEntry): string[] {
  switch (entry.kind) {
    case 'media':
      return [(entry.item as Media).file];
    case 'system':
      return [(entry.item as SystemRef).path];
    case 'scene':
      return (entry.item as Scene).takes.flatMap((t) => t.recordings.map((r) => r.file));
    case 'take':
      return (entry.item as Take).recordings.map((r) => r.file);
    default:
      return [];
  }
}

/**
 * "Eliminar para siempre" and "Vaciar papelera": removes the entries and
 * returns the files the host can now delete. Not a history step: call
 * cutForPurge on the history afterwards.
 */
export function purge(project: Project, entryIds: readonly string[] | 'all'): { project: Project; files: string[] } {
  const gone = (e: TrashEntry) => entryIds === 'all' || entryIds.includes(e.id);
  const files = project.trash.filter(gone).flatMap(filesOf);
  return { project: { ...project, trash: project.trash.filter((e) => !gone(e)) }, files };
}
