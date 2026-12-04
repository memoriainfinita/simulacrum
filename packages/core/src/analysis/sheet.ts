// SPDX-License-Identifier: GPL-3.0-or-later
// The scene sheet (board AR) as plain data: devices, time signals, variables,
// messages and takes. The words come from the app; this only says what
// happens, where and when, from the flow and from running the scene without
// input (scene.ts).
import type { Device, Participant, Project, Scene, Take } from '../model/schema.ts';
import type { Value } from '../vars/store.ts';
import { isSystemVariable, systemVariableDefs } from '../vars/system.ts';
import { runScene } from './scene.ts';

export interface SheetDevice {
  deviceId: string;
  name: string;
  type: Device['type'];
  /** The system pack's name, as the project calls it. */
  system: string;
  locale: string;
  startScreen: string;
  idleScreen: Device['idleScreen'];
}

/** Something a time signal makes happen, at an instant of the scene. */
export type SheetHappening =
  | { kind: 'screen'; from: string; to: string; overlay: boolean }
  | { kind: 'closePopup'; screen: string }
  | { kind: 'message'; messageId: string; to: string }
  | { kind: 'variable'; variableId: string; value: Value }
  | { kind: 'sound'; mediaId: string };

export interface SheetSignal {
  atUs: number;
  deviceId: string;
  what: SheetHappening[];
}

/** A screen that stays until the actor does something: the rules that can leave it. */
export interface SheetWait {
  deviceId: string;
  /** When the screen was entered, in scene time. */
  fromUs: number;
  screen: string;
  screenId: string;
  /** Rules on that screen, its elements or the device that go to another screen. */
  ruleIds: string[];
}

export interface SheetVariable {
  variableId: string;
  name: string;
  system: boolean;
  /** For a system variable: one row per device that has it. */
  deviceId?: string;
  initial: Value;
  /** Rules that write it: where they are and the value they set. */
  writes: ({ deviceId: string; ruleId: string; value: Value } | { deviceId: string; ruleId: string; by: number })[];
}

export interface SceneSheet {
  sceneId: string;
  name: string;
  locale: string;
  fiction: Scene['fiction'];
  devices: SheetDevice[];
  signals: SheetSignal[];
  waits: SheetWait[];
  variables: SheetVariable[];
  messages: { messageId: string; name: string; from: string; to: string }[];
  takes: { takeId: string; name: string; durationUs?: number; notes: string }[];
  /** The signals went on past the horizon. */
  truncated: boolean;
}

/** Every action list of a rule, nested ones included. */
function* actionsOf(list: readonly Participant['rules'][number]['actions'][number][]): Generator<Participant['rules'][number]['actions'][number]> {
  for (const a of list) {
    yield a;
    if (a.type === 'if') {
      yield* actionsOf(a.then);
      yield* actionsOf(a.else);
    } else if (a.type === 'notify') {
      yield* actionsOf(a.onTap);
    }
  }
}

function rulesOf(p: Participant) {
  return [...p.rules, ...p.screens.flatMap((s) => [...s.rules, ...s.elements.flatMap((e) => e.rules)])];
}

/** Rules that can take the device away from `screenId` (or close it, for a popup). */
function leavingRules(p: Participant, screenId: string): string[] {
  const screen = p.screens.find((s) => s.id === screenId);
  if (!screen) return [];
  const here = [...screen.rules, ...screen.elements.flatMap((e) => e.rules)];
  const anywhere = p.rules;
  return [...here, ...anywhere]
    .filter((r) => r.event.type !== 'sceneTime' && r.event.type !== 'screenTime')
    .filter((r) => [...actionsOf(r.actions)].some((a) => a.type === 'goTo' || a.type === 'back' || a.type === 'closePopup'))
    .map((r) => r.id);
}

export function sceneSheet(project: Project, sceneId: string, horizonUs: number): SceneSheet {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`scene ${sceneId} not found`);
  const deviceOf = (id: string) => project.devices.find((d) => d.id === id);
  const screenName = (deviceId: string, screenId: string) =>
    scene.participants.find((p) => p.deviceId === deviceId)?.screens.find((s) => s.id === screenId)?.name ?? screenId;

  const devices: SheetDevice[] = scene.participants.flatMap((p) => {
    const d = deviceOf(p.deviceId);
    if (!d) return [];
    return [
      {
        deviceId: d.id,
        name: d.name,
        type: d.type,
        system: project.systems.find((s) => s.id === d.profile.systemId)?.name ?? '',
        locale: p.locale ?? scene.locale,
        startScreen: screenName(p.deviceId, p.startScreenId),
        idleScreen: d.idleScreen,
      },
    ];
  });

  // Signals: what happens by time alone, with no take's starting state.
  const byInstant = new Map<string, SheetSignal>();
  const at = (deviceId: string, atUs: number): SheetHappening[] => {
    const key = `${atUs}/${deviceId}`;
    let s = byInstant.get(key);
    if (!s) byInstant.set(key, (s = { atUs, deviceId, what: [] }));
    return s.what;
  };
  const lastWrite = new Map<string, Value>();
  const open = new Map<string, { screenId: string; fromUs: number }>();
  const { devices: ran, truncated } = runScene(project, sceneId, null, horizonUs, (d, before, effects, atUs) => {
    for (const e of effects) {
      if (e.type === 'navigate') at(d.id, atUs).push({ kind: 'screen', from: screenName(d.id, e.from), to: screenName(d.id, e.to), overlay: e.overlay });
      else if (e.type === 'closePopup') at(d.id, atUs).push({ kind: 'closePopup', screen: screenName(d.id, e.screenId) });
      else if (e.type === 'sendMessage') at(d.id, atUs).push({ kind: 'message', messageId: e.envelope.messageId, to: e.envelope.to });
      else if (e.type === 'playSound' && e.offsetUs === 0) at(d.id, atUs).push({ kind: 'sound', mediaId: e.mediaId });
    }
    for (const [id, value] of Object.entries(d.state.vars.values)) {
      if (isSystemVariable(id) || before.vars.values[id] === value) continue;
      if (lastWrite.get(id) === value) continue;
      lastWrite.set(id, value);
      at(d.id, atUs).push({ kind: 'variable', variableId: id, value });
    }
    const now = d.state.popup?.id ?? d.state.screen.id;
    if (now !== (before.popup?.id ?? before.screen.id)) open.set(d.id, { screenId: now, fromUs: atUs });
  });
  const signals = [...byInstant.values()].filter((s) => s.what.length > 0).sort((a, b) => a.atUs - b.atUs || devices.findIndex((x) => x.deviceId === a.deviceId) - devices.findIndex((x) => x.deviceId === b.deviceId));

  // Where each device is left waiting for the actor.
  const waits: SheetWait[] = ran.flatMap((d) => {
    const p = scene.participants.find((x) => x.deviceId === d.id)!;
    const last = open.get(d.id) ?? { screenId: d.state.popup?.id ?? d.state.screen.id, fromUs: 0 };
    const ruleIds = leavingRules(p, last.screenId);
    return ruleIds.length > 0 ? [{ deviceId: d.id, fromUs: last.fromUs, screen: screenName(d.id, last.screenId), screenId: last.screenId, ruleIds }] : [];
  });

  const writesOf = (variableId: string, only?: string): SheetVariable['writes'] =>
    scene.participants
      .filter((p) => only === undefined || p.deviceId === only)
      .flatMap((p) =>
        rulesOf(p).flatMap((r) =>
          [...actionsOf(r.actions)].flatMap((a): SheetVariable['writes'] => {
            if (a.type === 'setVariable' && a.variableId === variableId) return [{ deviceId: p.deviceId, ruleId: r.id, value: a.value }];
            if (a.type === 'incrementVariable' && a.variableId === variableId) return [{ deviceId: p.deviceId, ruleId: r.id, by: a.by }];
            return [];
          }),
        ),
      );
  const variables: SheetVariable[] = [
    ...scene.variables.map((v) => ({ variableId: v.id, name: v.name, system: false, initial: v.initial, writes: writesOf(v.id) })),
    // A system variable goes in where the scene does something with it: a rule writes it, or the device starts it apart from the fiction.
    ...scene.participants.flatMap((p) =>
      systemVariableDefs(scene.fiction, p.system)
        .filter((v) => writesOf(v.id, p.deviceId).length > 0 || p.system?.[v.name as keyof NonNullable<Participant['system']>] !== undefined)
        .map((v) => ({ variableId: v.id, name: v.name, system: true, deviceId: p.deviceId, initial: v.initial, writes: writesOf(v.id, p.deviceId) })),
    ),
  ];

  return {
    sceneId,
    name: scene.name,
    locale: scene.locale,
    fiction: scene.fiction,
    devices,
    signals,
    waits,
    variables,
    messages: scene.messages.map((m) => ({ messageId: m.id, name: m.name, from: m.from, to: m.to })),
    takes: scene.takes.map((x: Take) => ({ takeId: x.id, name: x.name, ...(x.durationUs !== undefined ? { durationUs: x.durationUs } : {}), notes: x.notes ?? '' })),
    truncated,
  };
}
