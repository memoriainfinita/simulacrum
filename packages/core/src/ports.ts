// SPDX-License-Identifier: GPL-3.0-or-later
// The core does not use browser services: it defines these ports and the
// implementations (IndexedDB, OPFS, WebRTC, AudioContext, timers) are given
// to it from outside.
import type { Effect, MessageEnvelope } from './engine/types.ts';
import type { Snapshot } from './log/snapshot.ts';
import type { VarOp } from './vars/store.ts';

export interface Clock {
  /** Monotonic microseconds; restarts from zero after a reload. */
  monotonic(): number;
  /** Wall-clock microseconds since the Unix epoch. */
  wall(): number;
}

export interface Storage {
  loadProject(projectId: string): Promise<unknown | null>;
  saveProject(projectId: string, projectJson: unknown): Promise<void>;
  appendLog(projectId: string, takeId: string, deviceId: string, lines: string): Promise<void>;
  readLog(projectId: string, takeId: string, deviceId: string): Promise<string | null>;
  saveSnapshot(snapshot: Snapshot): Promise<void>;
  loadSnapshot(): Promise<Snapshot | null>;
}

export type TransportPayload =
  | { type: 'message'; envelope: MessageEnvelope }
  | { type: 'variableOp'; op: VarOp };

export interface Transport {
  send(payload: TransportPayload): void;
  onReceive(handler: (payload: TransportPayload) => void): () => void;
}

/** Sound, video, vibration and the rest of the effects that leave the core. */
export interface MediaOutput {
  apply(effect: Effect): void;
}

/** Only used by editing operations: the engine never creates ids. */
export interface IdSource {
  next(): string;
}
