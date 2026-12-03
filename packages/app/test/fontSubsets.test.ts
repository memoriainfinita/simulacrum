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

const JP = 'app:fonts/noto-sans-jp/NotoSansJP.ttf';

/** The first device's part, with a line of Japanese in its scene. */
const firstPart = (p: Project, text = '今向かってる') => {
  const scene = p.scenes[0]!;
  p.scenes[0] = { ...scene, name: `${scene.name} ${text}` };
  return { deviceId: scene.participants[0]!.deviceId, sceneId: scene.id };
};

describe('fonts cut for a device', () => {
  it('names a cut of the Chinese, Japanese, Korean and emoji fonts the part writes; the others go whole', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p);
    const { slice, subsets } = actorSlice(p, deviceId, [sceneId], '1.0.0');
    const fonts = subsets.map((s) => s.font);
    expect(fonts).toContain(JP);
    expect(fonts.some((f) => f.includes('inter') || f.includes('arabic') || f.includes('kr'))).toBe(false);
    for (const s of subsets) expect(s.path).toMatch(/^subsets\/[0-9a-f]{16}\.ttf$/);
    const device = slice.devices[0]!;
    const ref = slice.systems.find((s) => s.id === device.profile.systemId)!;
    expect(ref.subsets).toEqual(Object.fromEntries(subsets.map((s) => [s.font, s.path])));
    expect(loadProject(JSON.parse(JSON.stringify(slice)), projectChain, { actorSlice: true }).status).toBe('ok');
    const drawn = packOf(slice, device.profile.systemId, device.type)!;
    expect(drawn.fonts.find((f) => f.file.includes('jp') || f.file === ref.subsets![JP])!.file).toBe(ref.subsets![JP]);
    expect(drawn.fonts.find((f) => f.family === 'Inter')!.file).toBe('app:fonts/inter/Inter.ttf');
  });

  it('for a part in Latin letters, cuts only the emoji font (the keyboard signs fall in its range)', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p, 'ñ');
    const { subsets } = actorSlice(p, deviceId, [sceneId], '1.0.0');
    expect(subsets.map((s) => s.font)).toEqual(['app:fonts/noto-color-emoji/NotoColorEmoji-COLRv1.ttf']);
  });

  it('a device whose pack is in the trash is sent the built-in one of its type, with its cuts', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p);
    const gone = p.devices.find((d) => d.id === deviceId)!.profile.systemId;
    p.systems = p.systems.filter((s) => s.id !== gone);
    const { slice, subsets } = actorSlice(p, deviceId, [sceneId], '1.0.0');
    const device = slice.devices[0]!;
    expect(device.profile.systemId).toBe('builtin-movil-oscuro');
    expect(p.devices.find((d) => d.id === deviceId)!.profile.systemId).toBe(gone);
    const ref = slice.systems.find((s) => s.id === device.profile.systemId)!;
    expect(ref.path).toBe('systems/movil-oscuro');
    expect(subsets.map((s) => s.font)).toContain(JP);
    expect(ref.subsets![JP]).toBe(subsets.find((s) => s.font === JP)!.path);
    expect(loadProject(JSON.parse(JSON.stringify(slice)), projectChain, { actorSlice: true })).toMatchObject({ status: 'ok', notices: [] });
    expect(packOf(slice, device.profile.systemId, device.type)!.fonts.some((f) => f.file === ref.subsets![JP])).toBe(true);
  });

  it('keeps the name while the characters stay, and changes it with the app version or the text', () => {
    const p = project();
    const { deviceId, sceneId } = firstPart(p);
    const a = actorSlice(p, deviceId, [sceneId], '1.0.0').subsets;
    expect(actorSlice(p, deviceId, [sceneId], '1.0.0').subsets).toEqual(a);
    expect(actorSlice(p, deviceId, [sceneId], '1.0.1').subsets.map((s) => s.path)).not.toEqual(a.map((s) => s.path));
    p.scenes[0] = { ...p.scenes[0]!, name: `${p.scenes[0]!.name}、動かないで` };
    const b = actorSlice(p, deviceId, [sceneId], '1.0.0').subsets;
    expect(b.find((s) => s.font === JP)!.path).not.toBe(a.find((s) => s.font === JP)!.path);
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
