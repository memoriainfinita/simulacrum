// SPDX-License-Identifier: GPL-3.0-or-later
// The device profile (boards AF and AY). Screens are laid out in the
// profile's coordinates, so a new size or orientation fits the elements of
// every flow of the device to it in the same history step: each axis scales
// by its own ratio, free zones too (their points are in the frame's own
// coordinates). Map positions are left alone.
import type { Device, Element, Project } from '../model/schema.ts';
import { notice } from '../notice.ts';
import type { EditResult } from './history.ts';
import { done, invalid } from './ops.ts';
import { Tx } from './tx.ts';

export interface ProfileSize {
  width: number;
  height: number;
  orientation: Device['profile']['orientation'];
}

const round = (n: number) => Math.round(n * 100) / 100;

function scaled(el: Element, sx: number, sy: number): Element {
  const frame = { x: round(el.frame.x * sx), y: round(el.frame.y * sy), w: round(el.frame.w * sx), h: round(el.frame.h * sy) };
  if (el.type === 'touchZone' && el.points) return { ...el, frame, points: el.points.map((p) => ({ x: round(p.x * sx), y: round(p.y * sy) })) };
  return { ...el, frame };
}

/**
 * Changes the device's type (and, on a PC, whether it has a touch screen).
 * Settings the new type has no use for are set as the actor would ignore
 * them: no emulated keyboard off a phone or tablet, no response to an
 * undefined tap on a monitor, no vibration off a phone or tablet.
 */
export function setDeviceType(project: Project, deviceId: string, type: Device['type'], touchscreen: boolean): EditResult {
  const d = project.devices.findIndex((x) => x.id === deviceId);
  if (d < 0) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: deviceId }) };
  const device = project.devices[d]!;
  const handheld = type === 'phone' || type === 'tablet';
  const tap = type === 'monitor' ? 'none' : !handheld && device.simulation.undefinedTap === 'vibrate' ? 'flash' : device.simulation.undefinedTap;
  const next: Device = {
    ...device,
    type,
    touchscreen: handheld || (type === 'pc' && touchscreen),
    simulation: { ...device.simulation, emulatedKeyboard: handheld && device.simulation.emulatedKeyboard, undefinedTap: tap },
  };
  const bad = invalid('device', next);
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set(['devices', d], next);
  return done(tx, { code: 'deviceType', params: { kind: 'device', id: deviceId, name: device.name } });
}

/** Changes the profile's size and orientation; `fit` scales the elements of every flow of the device with it. */
export function resizeDevice(project: Project, deviceId: string, size: ProfileSize, fit: boolean): EditResult {
  const d = project.devices.findIndex((x) => x.id === deviceId);
  if (d < 0) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: deviceId }) };
  const device = project.devices[d]!;
  const profile = { ...device.profile, ...size };
  const bad = invalid('device', { ...device, profile });
  if (bad) return bad;
  const tx = new Tx(project);
  tx.set(['devices', d, 'profile'], profile);
  const sx = size.width / device.profile.width;
  const sy = size.height / device.profile.height;
  if (fit && (sx !== 1 || sy !== 1)) {
    project.scenes.forEach((scene, s) => {
      const p = scene.participants.findIndex((x) => x.deviceId === deviceId);
      if (p < 0) return;
      scene.participants[p]!.screens.forEach((screen, i) => {
        if (screen.elements.length === 0) return;
        tx.set(['scenes', s, 'participants', p, 'screens', i, 'elements'], screen.elements.map((el) => scaled(el, sx, sy)));
      });
    });
  }
  return done(tx, { code: 'resizeDevice', params: { kind: 'device', id: deviceId, name: device.name, width: size.width, height: size.height } });
}

type SystemRef = Project['systems'][number];

/**
 * The pack a device draws with: one the project refers to, or a built-in one
 * it does not refer to yet (`ref`, without a pack of its own), which joins the
 * project in the same step.
 */
export function setDeviceSystem(project: Project, deviceId: string, systemId: string, ref?: SystemRef): EditResult {
  const d = project.devices.findIndex((x) => x.id === deviceId);
  if (d < 0) return { status: 'refused', notice: notice('notFound', { kind: 'device', id: deviceId }) };
  const device = project.devices[d]!;
  const known = project.systems.some((s) => s.id === systemId);
  if (!known && (!ref || ref.id !== systemId || ref.pack)) return { status: 'refused', notice: notice('notFound', { kind: 'system', id: systemId }) };
  if (device.profile.systemId === systemId) return { status: 'refused', notice: notice('invalidEdit', { kind: 'device', id: deviceId, path: 'profile.systemId', message: 'unchanged' }) };
  const tx = new Tx(project);
  if (!known) tx.push(['systems'], ref);
  tx.set(['devices', d, 'profile', 'systemId'], systemId);
  return done(tx, { code: 'deviceSettings', params: { kind: 'device', id: deviceId, name: device.name } });
}
