// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/v1/llamada-de-marta.json' with { type: 'json' };
import { loadProject, loadSystemPack } from '../src/format/load.ts';
import { packFiles, packName, SystemPackSchema, type SystemPack } from '../src/model/system.ts';
import * as v from 'valibot';
import { structuredCloneJson } from './helpers.ts';

const pack = (over: Partial<SystemPack> = {}): SystemPack => ({
  formatVersion: 1,
  id: 'sys-own',
  name: 'Propio',
  author: 'mykl',
  license: 'GPL-3.0-or-later',
  deviceTypes: ['phone'],
  scripts: ['latin'],
  fonts: [{ family: 'Sans', file: 'fonts/sans.woff2', scripts: ['latin'], license: 'OFL-1.1' }],
  tokens: {
    color: { background: '#000', surface: '#111', text: '#fff', accent: '#b183f0', danger: '#f44', success: '#4f4' },
    typography: {},
    shape: {},
    motion: { transition: { type: 'none' } },
  },
  components: [
    {
      id: 'lock',
      role: 'lockScreen',
      deviceTypes: ['phone'],
      root: { id: 'r', kind: 'box', children: [{ id: 'bg', kind: 'image', image: 'images/wall.png' }, { id: 'n', kind: 'image', image: { slot: 'icon' } }] },
    },
  ],
  ...over,
});

const project = () => {
  const r = loadProject(fixture);
  if (r.status !== 'ok') throw new Error('fixture');
  return structuredCloneJson(r.value) as unknown as Record<string, unknown> & { systems: Record<string, unknown>[] };
};

describe('own system pack in the project', () => {
  it('loads a project whose system carries its pack', () => {
    const doc = project();
    doc.systems[0] = { ...doc.systems[0], pack: pack() };
    const r = loadProject(doc);
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.value.systems[0]?.pack?.name).toBe('Propio');
  });

  it('refuses a pack whose files step out of its folder', () => {
    for (const file of ['../x.woff2', 'fonts/../../x.woff2', '/abs.woff2', '.hidden', 'a\\b.woff2']) {
      const r = loadSystemPack(pack({ fonts: [{ family: 'Sans', file, scripts: ['latin'], license: 'OFL-1.1' }] }));
      expect(r.status, file).toBe('invalid');
    }
  });

  it('an icon part takes the slot cursor and no other', () => {
    const cursor = (icon: unknown) =>
      loadSystemPack(pack({ components: [{ id: 'c', role: 'cursor', deviceTypes: ['pc'], root: { id: 'i', kind: 'icon', icon } as never }] })).status;
    expect(cursor({ slot: 'cursor' })).toBe('ok');
    expect(cursor('hand')).toBe('ok');
    expect(cursor({ slot: 'time' })).toBe('invalid');
    expect(cursor('pointer')).toBe('invalid');
  });

  it('lists the files the pack points to, without the slots', () => {
    expect(packFiles(pack()).sort()).toEqual(['fonts/sans.woff2', 'images/wall.png']);
  });
});

describe('names in other languages', () => {
  const named = { name: 'Móvil claro', localizedNames: { en: 'Light phone', 'pt-BR': 'Celular claro' } };
  it('shows the exact tag, then the language, then any tag of it, then the name', () => {
    expect(packName(named, 'en')).toBe('Light phone');
    expect(packName(named, 'en-GB')).toBe('Light phone');
    expect(packName(named, 'pt-BR')).toBe('Celular claro');
    expect(packName(named, 'pt-PT')).toBe('Celular claro');
    expect(packName(named, 'de-DE')).toBe('Móvil claro');
    expect(packName({ name: 'Propio' }, 'en')).toBe('Propio');
  });
  it('a pack accepts them, keyed by language tags only', () => {
    const base = { ...pack(), localizedNames: { en: 'Own', 'es-419': 'Propio' } };
    expect(v.safeParse(SystemPackSchema, base).success).toBe(true);
    expect(v.safeParse(SystemPackSchema, { ...base, localizedNames: { 'not a tag': 'x' } }).success).toBe(false);
  });
});
