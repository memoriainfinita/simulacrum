// SPDX-License-Identifier: GPL-3.0-or-later
// What Preparar and the simulation need from the device being prepared: the
// devices to choose among, the one it is, and where its part of the scene
// comes from. A device joined to a central (JoinedActor) gets them over the
// network; a device on its own, without operator (board BB, "Un solo aparato"),
// from the project kept in this browser (LocalActor).
import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { deviceChoices, projectForActor, type Calibration, type DeviceChoice, type Project } from '@simulacrum/core';
import { keepProfile } from '../net/calibrationStore.ts';
import { rosterSource, type Roster } from '../net/central.ts';
import { instanceId } from '../net/identity.ts';
import type { RosterDevice } from '../net/joinedActor.ts';
import type { CentralLink } from '../net/centralLink.ts';
import type { PeerLink } from '../net/rtc.ts';
import { opfsMediaStore, type MediaFiles } from '../ports/mediaFiles.ts';

/** Where the device's part of a scene comes from. */
export interface SceneSource {
  readonly files: MediaFiles;
  scene(sceneId: string): Promise<Project | null>;
}

export interface ActiveScene {
  sceneId: string;
  name: string;
  deviceIds: readonly string[];
}

export interface PreparingActor {
  readonly roster: ReadonlySignal<Roster | null>;
  readonly deviceId: ReadonlySignal<string | null>;
  readonly asking: ReadonlySignal<string | null>;
  readonly refused: ReadonlySignal<string | null>;
  readonly replaced: ReadonlySignal<boolean>;
  readonly marked: ReadonlySignal<ReadonlySet<string>>;
  readonly choices: ReadonlySignal<Record<string, DeviceChoice>>;
  readonly device: ReadonlySignal<RosterDevice | null>;
  readonly active: ReadonlySignal<ActiveScene | null>;
  readonly plays: ReadonlySignal<boolean>;
  readonly ready: ReadonlySignal<boolean>;
  readonly receiving: ReadonlySignal<{ sent: number; total: number } | null>;
  readonly updateAsked: ReadonlySignal<boolean>;
  readonly held: ReadonlySignal<Record<string, string>>;
  readonly arrivals: ReadonlySignal<number>;
  readonly clockRunning: Signal<boolean>;
  /** The scene being played has begun, running or not (a device joined to a central). */
  readonly underWay?: Signal<boolean>;
  /** Without an operator the clock starts by itself, and the take is kept in this browser. */
  readonly solo: boolean;
  /** On its own the device also chooses the scene. */
  readonly scenes?: ReadonlySignal<readonly { id: string; name: string }[]>;
  chooseScene?(sceneId: string): void;
  /** Joined to a central: the link the simulation uses for the clock, the replica and the log. */
  readonly central?: CentralLink;
  /** The operator asked it to enter (on) or leave the simulation; `n` tells one request from the next. */
  readonly asked?: ReadonlySignal<{ on: boolean; n: number } | null>;
  /** Back on the network with a link read by "Reemparejar", as the same device (board AV). */
  rejoin?(link: PeerLink): void;
  /** Where the preparation stands, for the operator's panel; null in the simulation, which reports for itself. */
  report?(state: 'preparing' | 'ready' | null): void;
  /** "Antes de rodar" (AS): how many of its checks are marked, set by Preparar. */
  readonly checks: Signal<{ done: number; of: number } | null>;
  /** The operator's "Calibrar" (AK); `n` tells one request from the next. */
  readonly calibrateAsked: ReadonlySignal<number>;
  /**
   * A calibration profile measured here (AK): kept in this browser and sent
   * to the central to be saved in the project; without one, offered when it
   * pairs again.
   */
  saveCalibration(profile: Calibration): void;
  ask(deviceId: string): void;
  mark(id: string, on: boolean): void;
  project(): SceneSource | null;
}

/** "Un solo aparato, sin operador": the scene and device chosen here, the clock started on entering. */
export class LocalActor implements PreparingActor {
  readonly solo = true;
  readonly self = instanceId();
  readonly sceneId: Signal<string>;
  readonly deviceId = signal<string | null>(null);
  readonly asking = signal<string | null>(null);
  readonly refused = signal<string | null>(null);
  readonly replaced = signal(false);
  readonly marked = signal<ReadonlySet<string>>(new Set());
  readonly receiving = signal<{ sent: number; total: number } | null>(null);
  readonly updateAsked = signal(false);
  readonly arrivals = signal(0);
  readonly clockRunning = signal(false);
  readonly checks = signal<{ done: number; of: number } | null>(null);
  readonly calibrateAsked = signal(0);
  readonly scenes: ReadonlySignal<readonly { id: string; name: string }[]>;
  readonly roster: ReadonlySignal<Roster | null>;
  readonly choices: ReadonlySignal<Record<string, DeviceChoice>>;
  readonly device: ReadonlySignal<RosterDevice | null>;
  readonly active: ReadonlySignal<ActiveScene | null>;
  readonly plays: ReadonlySignal<boolean>;
  readonly ready: ReadonlySignal<boolean>;
  readonly held: ReadonlySignal<Record<string, string>>;
  private readonly source: SceneSource;

  constructor(readonly projectData: Project, files: MediaFiles = opfsMediaStore(projectData.id)) {
    const p = projectData;
    this.sceneId = signal(p.scenes[0]?.id ?? '');
    this.scenes = signal(p.scenes.map((s) => ({ id: s.id, name: s.name })));
    this.roster = computed(() => {
      const scene = p.scenes.find((s) => s.id === this.sceneId.value);
      if (!scene) return null;
      const id = this.deviceId.value;
      return { type: 'roster', ...rosterSource(p, scene), assignments: id ? { [id]: this.self } : {}, alive: [this.self] };
    });
    this.choices = computed(() => {
      const r = this.roster.value;
      return r ? deviceChoices(r.devices.map((d) => d.id), r.assignments, new Set(r.alive), this.self) : {};
    });
    this.device = computed(() => this.roster.value?.devices.find((d) => d.id === this.deviceId.value) ?? null);
    this.active = computed(() => {
      const scene = p.scenes.find((s) => s.id === this.sceneId.value);
      return scene ? { sceneId: scene.id, name: scene.name, deviceIds: scene.participants.map((x) => x.deviceId) } : null;
    });
    this.plays = computed(() => this.deviceId.value !== null && (this.active.value?.deviceIds.includes(this.deviceId.value) ?? false));
    this.ready = computed(() => this.plays.value);
    this.held = computed(() => Object.fromEntries(p.scenes.filter((s) => s.participants.some((x) => x.deviceId === this.deviceId.value)).map((s) => [s.id, 'local'])));
    this.source = {
      files,
      scene: async (sceneId) => {
        const id = this.deviceId.peek();
        return id ? projectForActor(p, id, [sceneId]) : null;
      },
    };
  }

  chooseScene(sceneId: string): void {
    this.sceneId.value = sceneId;
    const id = this.deviceId.peek();
    if (id !== null && !this.active.peek()?.deviceIds.includes(id)) this.deviceId.value = null;
  }

  ask(deviceId: string): void {
    this.deviceId.value = deviceId;
  }

  /** Without a central: kept here, sent when this browser pairs with one. */
  saveCalibration(profile: Calibration): void {
    const id = this.deviceId.peek();
    if (id) keepProfile(this.projectData.id, id, profile, false);
  }

  mark(id: string, on: boolean): void {
    const next = new Set(this.marked.peek());
    if (on) next.add(id);
    else next.delete(id);
    this.marked.value = next;
  }

  project(): SceneSource {
    return this.source;
  }
}
