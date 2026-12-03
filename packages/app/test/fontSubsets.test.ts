// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { loadProject, projectChain, type Project } from '@simulacrum/core';
import example from '../../core/fixtures/v1/llamada-de-marta.json';
import { actorSlice, cutFont, nameHash } from '../src/net/fontSubsets.ts';
import { packOf } from '../src/system/packs.ts';
import { FontSubsetter } from '../src/system/subset.ts';

const require = createRequire(import.meta.url);
const project = (): Project => {
  const r = loadProject(example);
  if (r.status !== 'ok') throw new Error('fixture');
  return structuredClone(r.value);
};

const firstPart = (p: Project) => {
  const scene = p.scenes[0]!;
  return { deviceId: scene.participants[0]!.deviceId, sceneId: scene.id };
};

describe('fonts cut for a device', () => {
  it('names a cut of each font whose scripts the part writes, and the device reads it from there', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p);
    const { slice, subsets } = actorSlice(p, deviceId, [sceneId], '1.0.0');
    const fonts = subsets.map((s) => s.font);
    expect(fonts).toContain('app:fonts/inter/Inter.ttf');
    expect(fonts.some((f) => f.includes('arabic') || f.includes('noto-sans-jp'))).toBe(false);
    for (const s of subsets) expect(s.path).toMatch(/^subsets\/[0-9a-f]{16}\.ttf$/);
    const device = slice.devices[0]!;
    const ref = slice.systems.find((s) => s.id === device.profile.systemId)!;
    expect(ref.subsets).toEqual(Object.fromEntries(subsets.map((s) => [s.font, s.path])));
    expect(loadProject(JSON.parse(JSON.stringify(slice)), projectChain, { actorSlice: true }).status).toBe('ok');
    const drawn = packOf(slice, device.profile.systemId, device.type)!;
    expect(drawn.fonts.find((f) => f.family === 'Inter')!.file).toBe(ref.subsets!['app:fonts/inter/Inter.ttf']);
  });

  it('keeps the name while the characters stay, and changes it with the app version or the text', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p);
    const a = actorSlice(p, deviceId, [sceneId], '1.0.0').subsets;
    expect(actorSlice(p, deviceId, [sceneId], '1.0.0').subsets).toEqual(a);
    expect(actorSlice(p, deviceId, [sceneId], '1.0.1').subsets.map((s) => s.path)).not.toEqual(a.map((s) => s.path));
    p.scenes[0] = { ...p.scenes[0]!, name: `${p.scenes[0]!.name} ŵ` };
    const b = actorSlice(p, deviceId, [sceneId], '1.0.0').subsets;
    expect(b.find((s) => s.font.includes('inter'))!.path).not.toBe(a.find((s) => s.font.includes('inter'))!.path);
    expect(nameHash('x')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('cuts the font, and sends it whole when HarfBuzz cannot read it', async () => {
    const hb = FontSubsetter.create(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')));
    const inter = new Blob([readFileSync(new URL('../public/fonts/inter/Inter.ttf', import.meta.url))]);
    const file = { path: 'subsets/0000000000000000.ttf', font: 'app:fonts/inter/Inter.ttf', codepoints: [...'Hola'].map((c) => c.codePointAt(0)!) };
    const cut = await cutFont(file, async () => inter, () => hb);
    expect(cut!.size).toBeLessThan(inter.size / 5);
    const woff2 = new Blob([new TextEncoder().encode('wOF2 not really')]);
    expect(await cutFont(file, async () => woff2, () => hb)).toBe(woff2);
    expect(await cutFont(file, async () => null, () => hb)).toBeNull();
  });
});
