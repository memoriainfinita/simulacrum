// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadProject, type Project } from '@simulacrum/core';
import fixture from '../../core/fixtures/v1/llamada-de-marta.json';
import { cachePath, filesInUse, orphans, staleCache, type StoredFile } from '../src/ports/mediaFiles.ts';

function marta(): Project {
  const r = loadProject(JSON.parse(JSON.stringify(fixture)));
  if (r.status !== 'ok') throw new Error('fixture');
  return r.value;
}

const DAY = 24 * 3600_000;
const file = (path: string, lastModified = 0): StoredFile => ({ path, size: 1, lastModified });

describe('project files', () => {
  it('counts the media and the media in the trash as in use', () => {
    const p = marta();
    p.trash.push({ id: 't1', kind: 'media', deletedAt: '2026-11-30T00:00:00Z', origin: {}, item: { id: 'm-old', name: 'old', kind: 'image', file: 'assets/m-old-1.png' } });
    expect([...filesInUse(p)].sort()).toEqual(['assets/aviso.ogg', 'assets/clip.webm', 'assets/m-old-1.png', 'assets/marta.png', 'assets/tono.ogg']);
  });

  it('sweeps only unused files under assets/ older than a day', () => {
    const p = marta();
    const now = 10 * DAY;
    const files = [file('assets/tono.ogg'), file('assets/m-x-1.png'), file('assets/m-y-1.png', now - 1000), file('logs/t.1.d.jsonl'), file('cache/assets/m-x-1.png.thumb')];
    expect(orphans(files, p, now)).toEqual(['assets/m-x-1.png']);
  });

  it('finds thumbnails whose file is gone', () => {
    const p = marta();
    const files = [file(cachePath('assets/clip.webm', 'thumb')), file(cachePath('assets/tono.ogg', 'peaks')), file(cachePath('assets/m-x-1.webm', 'thumb'))];
    expect(staleCache(files, p)).toEqual(['cache/assets/m-x-1.webm.thumb']);
  });
});
