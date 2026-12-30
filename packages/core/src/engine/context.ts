// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only indexes over the project for one device in one scene. Not part of
// the device state: the state only holds ids, so it stays small and serialisable.
import type { Device, Element, Media, MessageDef, Participant, Project, Scene, Screen, VariableDef } from '../model/schema.ts';
import { systemVariableDefs } from '../vars/system.ts';

/** How late a message may arrive when nothing else is said. */
export const DEFAULT_LATE_US = 2_000_000;

export interface EngineOptions {
  /** Messages arriving later than this are dropped (default 2 s). */
  maxMessageDelayUs?: number;
  /** Depth of chained events (default 32). */
  chainLimit?: number;
  /** Notification display time when the action does not set one (default 5 s). */
  notificationUs?: number;
}

export interface EngineContext {
  scene: Scene;
  participant: Participant;
  device: Device;
  locale: string;
  screens: Map<string, Screen>;
  elements: Map<string, { element: Element; screen: Screen }>;
  media: Map<string, Media>;
  variables: Map<string, VariableDef>;
  messages: Map<string, MessageDef>;
  /**
   * Time from "Iniciar" to 00:00, the same on every device of the scene so all
   * share one 00:00: the slate length when the scene has the slate on.
   */
  preRollUs: number;
  /** This device draws the slate during the pre-roll; the others show their idle screen. */
  showsSlate: boolean;
  maxMessageDelayUs: number;
  chainLimit: number;
  notificationUs: number;
}

export function createContext(project: Project, sceneId: string, deviceId: string, options: EngineOptions = {}): EngineContext {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error(`scene ${sceneId} not found`);
  const participant = scene.participants.find((p) => p.deviceId === deviceId);
  if (!participant) throw new Error(`device ${deviceId} does not take part in scene ${sceneId}`);
  const device = project.devices.find((d) => d.id === deviceId);
  if (!device) throw new Error(`device ${deviceId} not found`);

  const screens = new Map(participant.screens.map((s) => [s.id, s]));
  const elements = new Map<string, { element: Element; screen: Screen }>();
  for (const screen of participant.screens) for (const element of screen.elements) elements.set(element.id, { element, screen });
  const slate = scene.slate;

  return {
    scene,
    participant,
    device,
    locale: participant.locale ?? scene.locale,
    screens,
    elements,
    media: new Map(project.media.map((m) => [m.id, m])),
    variables: new Map([...scene.variables, ...systemVariableDefs(scene.fiction, participant.system)].map((d) => [d.id, d])),
    messages: new Map(scene.messages.map((m) => [m.id, m])),
    preRollUs: slate.enabled ? slate.durationUs : 0,
    showsSlate: slate.enabled && slate.deviceIds.includes(deviceId),
    maxMessageDelayUs: options.maxMessageDelayUs ?? DEFAULT_LATE_US,
    chainLimit: options.chainLimit ?? 32,
    notificationUs: options.notificationUs ?? 5_000_000,
  };
}
