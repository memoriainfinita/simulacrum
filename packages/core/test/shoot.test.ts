// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject } from '../src/format/load.ts';
import { update } from '../src/edit/ops.ts';
import { defaultTracking, matchingProfile, profileFits, sameScreen } from '../src/edit/shoot.ts';
import type { Calibration, Project } from '../src/model/schema.ts';
import { structuredCloneJson } from './helpers.ts';

const project = (): Project => {
  const r = loadProject(structuredCloneJson(fixture) as never);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};

const profile = (width: number, height: number): Calibration => ({
  screen: { type: 'phone', width, height, refreshHz: 60 },
  frames: { dropped: 0, total: 300 },
  colorTemperatureK: 5600,
  brightness: 0.8,
});

describe('shooting settings', () => {
  it('tracking and calibration are device fields, edited and validated with update', () => {
    const p = project();
    const id = p.devices[0]!.id;
    const ok = update(p, { kind: 'device', deviceId: id }, { tracking: defaultTracking(), calibration: profile(1080, 2400) });
    expect(ok.status).toBe('ok');
    const bad = update(p, { kind: 'device', deviceId: id }, { calibration: { ...profile(1080, 2400), colorTemperatureK: 9000 } });
    expect(bad.status).toBe('refused');
    const scene = p.scenes[0]!;
    expect(update(p, { kind: 'scene', sceneId: scene.id }, { slate: { ...scene.slate, size: 0.1 } }).status).toBe('refused');
  });

  it('a profile fits a screen of the same type and resolution, turned either way', () => {
    expect(sameScreen({ type: 'phone', width: 1080, height: 2400 }, { type: 'phone', width: 2400, height: 1080 })).toBe(true);
    expect(sameScreen({ type: 'phone', width: 1080, height: 2400 }, { type: 'tablet', width: 1080, height: 2400 })).toBe(false);
    const phone = project().devices.find((d) => d.type === 'phone')!;
    // 390 × 844 is 2.164; 1080 × 2340 is 2.167.
    expect(profileFits(profile(1080, 2340), phone)).toBe(true);
    expect(profileFits(profile(1080, 1920), phone)).toBe(false);
    expect(profileFits(profile(1080, 1920), { ...phone, calibration: profile(1920, 1080) })).toBe(true);
  });

  it('replacing a device offers a profile made on the same screen, its own first', () => {
    const p = project();
    const [a] = p.devices;
    const devices = [{ ...a!, calibration: profile(1080, 2400) }, { ...a!, id: 'other', calibration: { ...profile(1440, 3200), brightness: 0.5 } }];
    const q = { ...p, devices };
    expect(matchingProfile(q, a!.id, { type: 'phone', width: 2400, height: 1080 })?.brightness).toBe(0.8);
    expect(matchingProfile(q, a!.id, { type: 'phone', width: 1440, height: 3200 })?.brightness).toBe(0.5);
    expect(matchingProfile(q, a!.id, { type: 'phone', width: 720, height: 1600 })).toBeNull();
  });
});
