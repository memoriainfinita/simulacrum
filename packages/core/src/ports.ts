// SPDX-License-Identifier: GPL-3.0-or-later
// The core does not use browser services: it defines these ports and the
// implementations (IndexedDB, OPFS, WebRTC, AudioContext, timers) are given
// to it from outside.
import type { Effect } from './engine/types.ts';
import type { Snapshot } from './log/snapshot.ts';
import type { Wire } from './protocol/wire.ts';

export interface Clock {
  /** Monotonic microseconds; restarts from zero after a reload. */
  monotonic(): number;
  /** Wall-clock microseconds since the Unix epoch. */
  wall(): number;
}

export interface Storage {
  loadProject(projectId: string): Promise<unknown | null>;
  saveProject(projectId: string, projectJson: unknown): Promise<void>;
  /**
   * One log per attempt at a take: `run` is the run of the take (each full
   * reset starts a new one), so recording a take again never mixes attempts.
   */
  appendLog(projectId: string, takeId: string, run: number, deviceId: string, lines: string): Promise<void>;
  readLog(projectId: string, takeId: string, run: number, deviceId: string): Promise<string | null>;
  saveSnapshot(snapshot: Snapshot): Promise<void>;
  loadSnapshot(): Promise<Snapshot | null>;
}

/** Carries protocol messages; routing to the right device is the transport's job. */
export interface Transport {
  send(message: Wire): void;
  /** Delivers messages already validated with parseWire. Returns an unsubscribe function. */
  onReceive(handler: (message: Wire) => void): () => void;
}

/** Sound, video, vibration and the rest of the effects that leave the core. */
export interface MediaOutput {
  apply(effect: Effect): void;
}

/** Only used by editing operations: the engine never creates ids. */
export interface IdSource {
  next(): string;
}
