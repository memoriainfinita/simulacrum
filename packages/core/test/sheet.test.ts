// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { sceneSheet } from '../src/analysis/sheet.ts';
import { update } from '../src/edit/ops.ts';
import { marta, S } from './helpers.ts';

describe('scene sheet (board AR)', () => {
  const sheet = sceneSheet(marta(), 'scene-1', 120 * S);

  it('lists the devices with their system, locale, first and idle screen', () => {
    expect(sheet.devices.map((d) => [d.name, d.type, d.system, d.locale, d.startScreen, d.idleScreen])).toEqual([
      ['Móvil de Ana', 'phone', 'Móvil oscuro', 'es-ES', 'Bloqueo', 'black'],
      ['Portátil de Marta', 'pc', 'Móvil oscuro', 'es-ES', 'Escritorio', 'black'],
    ]);
  });

  it('gives what time alone makes happen, in order', () => {
    expect(sheet.signals.map((s) => [s.atUs / S, s.deviceId, s.what.map((w) => w.kind)])).toEqual([
      [3, 'dev-phone', ['screen', 'sound', 'variable']],
      [23, 'dev-phone', ['screen']],
      [30, 'dev-phone', ['screen']],
    ]);
    expect(sheet.signals[0]!.what[0]).toEqual({ kind: 'screen', from: 'Bloqueo', to: 'Llamada', overlay: false });
    expect(sheet.signals[2]!.what[0]).toEqual({ kind: 'screen', from: 'Bloqueo', to: 'Batería baja', overlay: true });
    expect(sheet.truncated).toBe(false);
  });

  it('says where a device waits for the actor and which rules leave', () => {
    expect(sheet.waits).toEqual([{ deviceId: 'dev-phone', fromUs: 30 * S, screen: 'Batería baja', screenId: 's-battery', ruleIds: ['r-ok', 'r-hangup', 'r-low'] }]);
  });

  it('gives the variables with the rules that write them, system ones only when the scene uses them', () => {
    expect(sheet.variables.map((v) => [v.name, v.system, v.deviceId ?? null, v.initial, v.writes])).toEqual([
      ['contestada', false, null, false, [{ deviceId: 'dev-phone', ruleId: 'r-accept', value: true }]],
      ['intentos', false, null, 0, [{ deviceId: 'dev-phone', ruleId: 'r-ring', by: 1 }]],
      ['battery', true, 'dev-phone', 12, [{ deviceId: 'dev-phone', ruleId: 'r-drain', value: 5 }]],
    ]);
  });

  it('gives messages and takes with their notes', () => {
    expect(sheet.messages.map((m) => m.name)).toEqual(['Marta ha llegado', 'Leído']);
    const p = marta();
    const r = update(p, { kind: 'take', sceneId: 'scene-1', id: 'take-1' }, { notes: 'Ana duda antes de contestar' });
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(sceneSheet(r.change.project,'scene-1', 120 * S).takes[0]).toEqual({ takeId: 'take-1', name: 'Toma 1', notes: 'Ana duda antes de contestar' });
  });
});
