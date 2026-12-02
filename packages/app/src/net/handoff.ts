// SPDX-License-Identifier: GPL-3.0-or-later
// What an operator that takes control hands to the editor it becomes (board
// AV): its direct links, which become the central's, and where the scene and
// its devices stood, as the old central last told it, on this page's clock.
import type { Assignments } from '@simulacrum/core';
import type { TakePoint } from '../editor/rehearsal.ts';
import type { ProjectLock } from '../ports/projectLock.ts';
import type { PeerSession } from './peer.ts';

/** How a joined page becomes the central: the editor's code first, then the operator lets go of its links. */
export interface BecomeCentral {
  /** Loads the editor's code ahead, so taking control does not wait for it. */
  prepare(): Promise<unknown>;
  /** Fails, leaving the operator as it is, when the editor cannot load. */
  become(take: () => Handoff | null): Promise<void>;
}

export interface Handoff {
  projectId: string;
  /** Taken when the project first arrived: the editor keeps it. */
  lock: ProjectLock;
  /** Where the lock's asks go from now on: the editor's store. */
  bindLock(events: { flush: () => Promise<void>; lost: () => void }): void;
  /** Every direct link of this device: told of the takeover once the editor listens to them. */
  sessions: readonly PeerSession[];
  assignments: Assignments;
  /** The other operators, in the order they paired. */
  order: readonly string[];
  activeSceneId: string | null;
  /** The clock on this page's time; null when there was no active scene. */
  point: TakePoint | null;
  /** Devices playing on real hardware when the central went. */
  inSimulation: readonly string[];
  /** The central that went: told so if it comes back. */
  formerCentral: string | null;
}
