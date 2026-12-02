// SPDX-License-Identifier: GPL-3.0-or-later
// Pure decisions of the network layer: versions, succession, assignment,
// what each device receives, what is blocked while the clock runs, and the
// warning when a take runs past its duration.
import type { Project, Scene, Take } from '../model/schema.ts';
import { actionsOf, rulesOf } from '../model/walk.ts';
import { notice, type Notice } from '../notice.ts';

// ---------------------------------------------------------------- versions

export interface VersionInfo {
  appVersion: string;
  /** Highest formatVersion this app understands. */
  formatVersion: number;
}

export type Compatibility =
  | { status: 'same' }
  /** Same format: only a warning, work goes on. */
  | { status: 'appDiffers' }
  /** The other device cannot read the project: it receives nothing until it updates. */
  | { status: 'remoteMustUpdate' }
  | { status: 'localMustUpdate' };

export function compatibility(local: VersionInfo, remote: VersionInfo): Compatibility {
  if (remote.formatVersion < local.formatVersion) return { status: 'remoteMustUpdate' };
  if (remote.formatVersion > local.formatVersion) return { status: 'localMustUpdate' };
  return local.appVersion === remote.appVersion ? { status: 'same' } : { status: 'appDiffers' };
}

// ---------------------------------------------------------------- succession

export interface Operator {
  instanceId: string;
  /** Order of pairing: the first paired comes first. */
  pairedAt: number;
}

export function successionOrder(operators: readonly Operator[]): string[] {
  return [...operators].sort((a, b) => a.pairedAt - b.pairedAt || (a.instanceId < b.instanceId ? -1 : 1)).map((o) => o.instanceId);
}

export type TakeoverView =
  | { kind: 'none' }
  /** Only the next in order sees "Tomar el control". */
  | { kind: 'canTakeOver' }
  | { kind: 'waiting'; for: string };

/** What an operator sees when the central has gone. */
export function takeoverView(order: readonly string[], alive: ReadonlySet<string>, self: string, centralAlive: boolean): TakeoverView {
  if (centralAlive) return { kind: 'none' };
  const next = order.find((id) => alive.has(id));
  if (next === undefined) return { kind: 'none' };
  return next === self ? { kind: 'canTakeOver' } : { kind: 'waiting', for: next };
}

// ---------------------------------------------------------------- assignment

export type Assignments = Record<string, string>;

/** A physical device takes a project device; one it replaces is released. */
export function assign(assignments: Assignments, deviceId: string, instanceId: string): { assignments: Assignments; replaced: string | null } {
  const next: Assignments = {};
  for (const [d, i] of Object.entries(assignments)) if (i !== instanceId) next[d] = i;
  const replaced = assignments[deviceId] !== undefined && assignments[deviceId] !== instanceId ? assignments[deviceId]! : null;
  next[deviceId] = instanceId;
  return { assignments: next, replaced };
}

/** "Este dispositivo lo lleva ahora otro aparato" when another instance holds the device. */
export function whoAmI(assignments: Assignments, instanceId: string, rememberedDeviceId: string | null): { deviceId: string } | { replaced: string } | null {
  const own = Object.entries(assignments).find(([, i]) => i === instanceId);
  if (own) return { deviceId: own[0] };
  if (rememberedDeviceId !== null && assignments[rememberedDeviceId] !== undefined) return { replaced: rememberedDeviceId };
  return null;
}

/**
 * The central's answer to "I am this device": refused while another linked
 * instance holds it; one that holds it but is not linked (a broken phone) is
 * replaced.
 */
export function requestAssign(
  assignments: Assignments,
  alive: ReadonlySet<string>,
  deviceId: string,
  instanceId: string,
): { status: 'taken' } | { status: 'ok'; assignments: Assignments; replaced: string | null } {
  const holder = assignments[deviceId];
  if (holder !== undefined && holder !== instanceId && alive.has(holder)) return { status: 'taken' };
  return { status: 'ok', ...assign(assignments, deviceId, instanceId) };
}

/**
 * How each device of the roster looks to the one choosing (board AX):
 * free, its own, held by a linked device (cannot be chosen), or held by one
 * that does not answer (chosen with "Sustituir").
 */
export type DeviceChoice = 'free' | 'mine' | 'taken' | 'lost';

export function deviceChoices(deviceIds: readonly string[], assignments: Assignments, alive: ReadonlySet<string>, self: string): Record<string, DeviceChoice> {
  const out: Record<string, DeviceChoice> = {};
  for (const id of deviceIds) {
    const holder = assignments[id];
    out[id] = holder === undefined ? 'free' : holder === self ? 'mine' : alive.has(holder) ? 'taken' : 'lost';
  }
  return out;
}

// ---------------------------------------------------------------- what is sent

/** Operators get the whole project; the trash never travels. */
export function projectForOperator(project: Project): Project {
  return { ...project, trash: [] };
}

/** Actors get only their part of the chosen scenes: screens, media and system pack. */
export function projectForActor(project: Project, deviceId: string, sceneIds: readonly string[]): Project {
  const scenes: Scene[] = project.scenes
    .filter((s) => sceneIds.includes(s.id))
    .map((s) => ({
      ...s,
      participants: s.participants.filter((p) => p.deviceId === deviceId),
      // Messages it sends or receives; the slate only for itself.
      messages: s.messages.filter((m) => m.from === deviceId || m.to === deviceId),
      slate: { ...s.slate, deviceIds: s.slate.deviceIds.filter((id) => id === deviceId) },
      takes: s.takes.map((t) => ({
        ...t,
        initial: {
          ...t.initial,
          startScreens: Object.fromEntries(Object.entries(t.initial.startScreens).filter(([id]) => id === deviceId)),
        },
        recordings: t.recordings.filter((r) => r.deviceId === deviceId),
      })),
    }))
    .filter((s) => s.participants.length > 0);
  const device = project.devices.filter((d) => d.id === deviceId);
  const media = new Set<string>();
  for (const s of scenes) {
    for (const p of s.participants) {
      for (const screen of p.screens) {
        if (screen.backgroundMediaId) media.add(screen.backgroundMediaId);
        for (const el of screen.elements) {
          if (el.type === 'image' || el.type === 'video') media.add(el.mediaId);
          if (el.type === 'system' && el.iconMediaId) media.add(el.iconMediaId);
        }
      }
      for (const site of rulesOf(p)) {
        for (const { action } of actionsOf(site.rule.actions)) {
          if (action.type === 'playSound') media.add(action.mediaId);
          if (action.type === 'notify' && action.iconMediaId) media.add(action.iconMediaId);
        }
      }
    }
  }
  for (const d of device) if (d.tracking?.imageMediaId) media.add(d.tracking.imageMediaId);
  const systems = new Set(device.map((d) => d.profile.systemId));
  return {
    ...project,
    devices: device,
    scenes,
    media: project.media.filter((m) => media.has(m.id)),
    systems: project.systems.filter((s) => systems.has(s.id)),
    trash: [],
  };
}

/** With the clock running, nothing is sent and the active scene does not change. */
export function guardWhileRunning(clockRunning: boolean, action: 'push' | 'activateScene'): Notice | null {
  return clockRunning ? notice('blockedWhileClockRunning', { action }) : null;
}

/**
 * The operator is warned once the scene time passes the take's duration. The
 * take is never cut: the scene goes on until the operator stops it. Null
 * without a duration or before reaching it.
 */
export function takeOverrun(take: Pick<Take, 'id' | 'durationUs'>, sceneUs: number): Notice | null {
  if (take.durationUs === undefined || sceneUs <= take.durationUs) return null;
  return notice('takeOverrun', { takeId: take.id, durationUs: take.durationUs, overUs: sceneUs - take.durationUs });
}
