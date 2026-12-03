// SPDX-License-Identifier: GPL-3.0-or-later
// Shooting settings of a device (boards K and AK): the tracking image and the
// calibration profile. Both are fields of the device, edited with `update`;
// these helpers give the defaults and decide when a profile fits a screen.
import type { Calibration, Device, Project, Tracking } from '../model/schema.ts';
import * as v from 'valibot';
import { CalibrationSchema, KELVIN } from '../model/schema.ts';
import { notice } from '../notice.ts';
import type { EditResult } from './history.ts';
import { done } from './ops.ts';
import { Tx } from './tx.ts';

/** Tracking as a device starts: off, generated markers covering the screen. */
export function defaultTracking(): Tracking {
  return { enabled: false, fit: 'cover', scale: 1, margin: 0.04, brightness: 0.8, background: '#0b0b0b' };
}

/**
 * "Aplicar a" (board K): one device's tracking copied to others, in one
 * history step. A device that does not hold the image's medium would show
 * nothing: the media are the project's, so every device can.
 */
export function applyTracking(project: Project, fromId: string, toIds: readonly string[]): EditResult {
  const from = project.devices.find((d) => d.id === fromId);
  if (!from?.tracking) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: fromId }) };
  const tx = new Tx(project);
  for (const id of toIds) {
    const i = project.devices.findIndex((d) => d.id === id);
    if (i < 0 || id === fromId) continue;
    tx.set(['devices', i, 'tracking'], { ...from.tracking });
  }
  return done(tx, { code: 'tracking', params: { kind: 'device', id: fromId, name: from.name } });
}

/**
 * "Aplicar a otro dispositivo" (board AK): a profile copied to other devices,
 * in one history step. Whether it fits is for the caller to warn about
 * (`profileFits`); the person decides.
 */
export function applyCalibration(project: Project, profile: Calibration, toIds: readonly string[]): EditResult {
  const tx = new Tx(project);
  let name = '';
  for (const id of toIds) {
    const i = project.devices.findIndex((d) => d.id === id);
    if (i < 0) continue;
    name ||= project.devices[i]!.name;
    tx.set(['devices', i, 'calibration'], JSON.parse(JSON.stringify(profile)) as Calibration);
  }
  return done(tx, { code: 'calibration', params: { kind: 'device', id: toIds[0] ?? '', name } });
}

/** A calibration that changes nothing, for a device not calibrated yet. */
export const NEUTRAL_IMAGE = { colorTemperatureK: KELVIN.neutral, brightness: 1 } as const;

export interface RealScreen {
  type: Device['type'];
  /** Device pixels, in any orientation. */
  width: number;
  height: number;
}

/** The same kind of screen at the same resolution, turned either way. */
export function sameScreen(a: RealScreen, b: RealScreen): boolean {
  if (a.type !== b.type) return false;
  const [a1, a2] = [Math.min(a.width, a.height), Math.max(a.width, a.height)];
  const [b1, b2] = [Math.min(b.width, b.height), Math.max(b.width, b.height)];
  return a1 === b1 && a2 === b2;
}

/**
 * "Aplicar a otro dispositivo": whether the profile was made on a screen like
 * the target's. Without a calibration of its own the target's real screen is
 * not known, so its type and proportions are compared, within 2 %.
 */
export function profileFits(profile: Calibration, target: Device): boolean {
  if (target.calibration) return sameScreen(profile.screen, target.calibration.screen);
  if (profile.screen.type !== target.type) return false;
  const ratio = (w: number, h: number) => Math.max(w, h) / Math.min(w, h);
  const a = ratio(profile.screen.width, profile.screen.height);
  const b = ratio(target.profile.width, target.profile.height);
  return Math.abs(a - b) / b <= 0.02;
}

/**
 * Replacing a broken device (AX): a profile of the project made on the same
 * screen as the new device's, offered instead of calibrating again. The
 * device's own comes first.
 */
export function matchingProfile(project: Project, deviceId: string, screen: RealScreen): Calibration | null {
  const own = project.devices.find((d) => d.id === deviceId)?.calibration;
  if (own && sameScreen(own.screen, screen)) return own;
  for (const d of project.devices) if (d.calibration && sameScreen(d.calibration.screen, screen)) return d.calibration;
  return null;
}

/** A profile read back from storage or the network, or null when it is not one. */
export function parseCalibration(x: unknown): Calibration | null {
  const r = v.safeParse(CalibrationSchema, x);
  return r.success ? r.output : null;
}
