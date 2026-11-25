// SPDX-License-Identifier: GPL-3.0-or-later
// Resume after a close: the whole device state is saved; on reopening, the
// instant is recomputed from the device's own wall clock, because the
// monotonic clock starts again from zero after a reload or a reboot.
import { ENGINE_VERSION, FORMAT_VERSION } from '../format/versions.ts';
import type { DeviceState } from '../engine/types.ts';

export interface Snapshot {
  formatVersion: number;
  engineVersion: number;
  savedAtWallUs: number;
  savedAtCentralUs: number;
  state: DeviceState;
}

/**
 * `centralUs` is the central time now, read at the same moment as `wallUs`;
 * not the state's last processed instant, which can be well behind.
 */
export function takeSnapshot(state: DeviceState, wallUs: number, centralUs: number): Snapshot {
  return {
    formatVersion: FORMAT_VERSION,
    engineVersion: ENGINE_VERSION,
    savedAtWallUs: wallUs,
    savedAtCentralUs: Math.max(centralUs, state.centralUs),
    state: JSON.parse(JSON.stringify(state)) as DeviceState,
  };
}

export type Resumed =
  | { status: 'ok'; state: DeviceState; centralNowUs: number }
  | { status: 'incompatible'; formatVersion: number; engineVersion: number };

/**
 * Central time now, estimated as the central time at saving plus the wall
 * time elapsed since. The runtime then maps its new monotonic clock onto it.
 */
export function resumeSnapshot(snapshot: Snapshot, wallNowUs: number): Resumed {
  if (snapshot.formatVersion !== FORMAT_VERSION || snapshot.engineVersion !== ENGINE_VERSION) {
    return { status: 'incompatible', formatVersion: snapshot.formatVersion, engineVersion: snapshot.engineVersion };
  }
  const elapsed = Math.max(0, wallNowUs - snapshot.savedAtWallUs);
  return { status: 'ok', state: snapshot.state, centralNowUs: snapshot.savedAtCentralUs + elapsed };
}
