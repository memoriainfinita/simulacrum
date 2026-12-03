// SPDX-License-Identifier: GPL-3.0-or-later
// Calibration profiles measured on this browser (board AK), kept until the
// central has them: a device calibrated without a central (on its own, or
// with the central gone) sends its profile when it pairs again. Kept in
// localStorage, small: one profile per project and device.
import { parseCalibration, type Calibration } from '@simulacrum/core';

const KEY = 'simulacrum-calibration';

type Stored = Record<string, { profile: Calibration; sent: boolean }>;

const key = (projectId: string, deviceId: string) => `${projectId}:${deviceId}`;

function read(): Stored {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    const out: Stored = {};
    for (const [k, e] of Object.entries(raw as Record<string, { profile?: unknown; sent?: unknown }>)) {
      const profile = parseCalibration(e?.profile);
      if (profile) out[k] = { profile, sent: e.sent === true };
    }
    return out;
  } catch {
    return {};
  }
}

function write(all: Stored): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage refused: the profile lives only as long as this page.
  }
}

/** Keeps a profile measured here; `sent` once the central has it. */
export function keepProfile(projectId: string, deviceId: string, profile: Calibration, sent: boolean): void {
  write({ ...read(), [key(projectId, deviceId)]: { profile, sent } });
}

/** A profile measured here that the central does not have yet. */
export function unsentProfile(projectId: string, deviceId: string): Calibration | null {
  const e = read()[key(projectId, deviceId)];
  return e && !e.sent ? e.profile : null;
}

export function markSent(projectId: string, deviceId: string): void {
  const all = read();
  const e = all[key(projectId, deviceId)];
  if (e) write({ ...all, [key(projectId, deviceId)]: { ...e, sent: true } });
}
