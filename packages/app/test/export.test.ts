// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { createContext, createDeviceState, loadProject, update, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { es } from '../src/i18n.ts';
import { sheetPage, type SheetOptions } from '../src/export/sheetModel.ts';
import { fontRuns } from '../src/export/sheetPdf.ts';
import { splitProresFrames } from '../src/export/prores.ts';
import { FrameSource, isNotSaved, VideoNotSavedError } from '../src/export/videoExport.ts';
import { drift } from '../src/actor/elements.tsx';
import { clockTime } from '../src/editor/words.ts';

const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
};
const ALL: SheetOptions = { devices: true, signals: true, variables: true, takes: true, screens: true };

describe('scene sheet model', () => {
  it('has the tables asked for, in order, with as many cells as columns', () => {
    const p = project();
    const page = sheetPage(p, p.scenes[0]!.id, ALL, es);
    expect(page.title).toBe(p.scenes[0]!.name);
    expect(page.fiction).not.toBeNull();
    expect(page.tables.map((t) => t.id)).toEqual(expect.arrayContaining(['devices', 'signals', 'variables', 'takes']));
    for (const t of page.tables) {
      expect(t.widths).toHaveLength(t.columns.length);
      for (const row of t.rows) expect(row).toHaveLength(t.columns.length);
      for (const m of t.mono) expect(m).toBeLessThan(t.columns.length);
    }
  });

  it('leaves out what is not asked for', () => {
    const p = project();
    const page = sheetPage(p, p.scenes[0]!.id, { devices: false, signals: true, variables: false, takes: false, screens: false }, es);
    expect(page.fiction).toBeNull();
    expect(page.screens).toEqual([]);
    expect(page.tables.map((t) => t.id)).not.toContain('devices');
    expect(page.tables.map((t) => t.id)).not.toContain('takes');
    expect(page.tables.map((t) => t.id)).toContain('signals');
  });

  it('lists the devices by name and the signals by scene time, the waits last', () => {
    const p = project();
    const page = sheetPage(p, p.scenes[0]!.id, ALL, es);
    const devices = page.tables.find((t) => t.id === 'devices')!;
    expect(devices.rows.map((r) => r[0])).toEqual(p.scenes[0]!.participants.map((x) => p.devices.find((d) => d.id === x.deviceId)!.name));
    const signals = page.tables.find((t) => t.id === 'signals')!;
    const times = signals.rows.map((r) => r[0]);
    expect(times.slice(0, 3)).toEqual([clockTime(3_000_000), clockTime(23_000_000), clockTime(30_000_000)]);
    expect(times[times.length - 1]).toBe('—');
  });

  it('carries the notes of the takes', () => {
    const p = project();
    const scene = p.scenes[0]!;
    const take = scene.takes[0]!;
    const r = update(p, { kind: 'take', sceneId: scene.id, id: take.id }, { notes: 'Marta duda antes de colgar' });
    if (r.status !== 'ok') throw new Error('update');
    const page = sheetPage(r.change.project, scene.id, ALL, es);
    expect(page.tables.find((t) => t.id === 'takes')!.rows.flat()).toContain('Marta duda antes de colgar');
  });

  it('has a screen per thumbnail when screens are in', () => {
    const p = project();
    const page = sheetPage(p, p.scenes[0]!.id, ALL, es);
    const total = p.scenes[0]!.participants.reduce((n, x) => n + x.screens.length, 0);
    expect(page.screens).toHaveLength(total);
  });
});

describe('font runs', () => {
  it('keeps Latin, Greek and Cyrillic in Inter, with spaces and digits joining the run', () => {
    expect(fontRuns('Hola αβγ Привет 12', 'jp')).toEqual([{ font: 'inter', text: 'Hola αβγ Привет 12' }]);
  });
  it('splits by script and gives han the language of the scene', () => {
    expect(fontRuns('Marta: 你好', 'sc')).toEqual([
      { font: 'inter', text: 'Marta: ' },
      { font: 'sc', text: '你好' },
    ]);
    expect(fontRuns('かな漢字', 'jp')).toEqual([{ font: 'jp', text: 'かな漢字' }]);
    expect(fontRuns('한국 ok', 'kr')).toEqual([
      { font: 'kr', text: '한국 ' },
      { font: 'inter', text: 'ok' },
    ]);
    expect(fontRuns('שלום مرحبا', 'jp').map((r) => r.font)).toEqual(['hebrew', 'arabic']);
  });
});

describe('ProRes frames', () => {
  const frame = (size: number, fill: number) => {
    const b = new Uint8Array(size).fill(fill);
    new DataView(b.buffer).setUint32(0, size);
    b.set([0x69, 0x63, 0x70, 0x66], 4);
    return b;
  };
  it('splits a raw stream into its frames', () => {
    const a = frame(20, 1);
    const b = frame(12, 2);
    const all = new Uint8Array([...a, ...b]);
    const out = splitProresFrames(all);
    expect(out.map((x) => x.length)).toEqual([20, 12]);
    expect(out[1]![8]).toBe(2);
  });
  it('refuses what is not a frame', () => {
    const bad = frame(16, 0);
    bad[4] = 0x78;
    expect(() => splitProresFrames(bad)).toThrow();
    expect(() => splitProresFrames(frame(16, 0).subarray(0, 12))).toThrow();
    expect(splitProresFrames(new Uint8Array())).toEqual([]);
  });
});

describe('a video the browser does not keep', () => {
  it('is told apart however deep the muxer wraps it, and nothing else is', () => {
    const refused = new VideoNotSavedError(new DOMException('gone', 'NotFoundError'));
    expect(isNotSaved(refused)).toBe(true);
    expect(isNotSaved(new Error('muxer', { cause: new Error('stream', { cause: refused }) }))).toBe(true);
    expect(isNotSaved(new Error('ffmpeg exited with 1'))).toBe(false);
    expect(isNotSaved(new DOMException('gone', 'NotFoundError'))).toBe(false);
    expect(isNotSaved('text')).toBe(false);
  });
});

describe('what the clean video draws from', () => {
  it('starts each export with nothing of the last one', () => {
    const p = project();
    const ctx = createContext(p, 'scene-1', 'dev-phone');
    const source = new FrameSource(ctx);
    const state = createDeviceState(ctx, { centralUs: 0, takeId: 'take-1', autoStart: false });
    source.show(state, 5_000_000, [
      { type: 'navigate', from: 's-call', to: 's-lock', overlay: false, transition: 'system', atUs: 5_000_000 },
      { type: 'touchFlash', x: 10, y: 10, atUs: 5_000_000 },
    ] as never);
    expect(source.transition.value).toMatchObject({ to: 's-lock', run: state.run });
    expect(source.flash.value).not.toBe(null);
    source.begin();
    expect([source.transition.value, source.flash.value, source.frame.value]).toEqual([null, null, null]);
  });

  it('measures a looping video the short way round', () => {
    expect(drift(9.98, 0.02, 10)).toBeCloseTo(0.04);
    expect(drift(0.02, 9.98, 10)).toBeCloseTo(0.04);
    expect(drift(9.98, 0.02, null)).toBeCloseTo(9.96);
    expect(drift(2, 7, 10)).toBeCloseTo(5);
  });
});
