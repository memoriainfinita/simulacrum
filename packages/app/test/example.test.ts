// SPDX-License-Identifier: GPL-3.0-or-later
// The built-in example, "This Is Not a Test": it loads in the current format,
// with no broken reference, every medium it names is in public/example, and
// the attempt it ships still matches what it plays (2026-12-28; recorded
// again with e2e/example.attempt.mjs when the example changes).
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createContext, flowFingerprint, loadProject, projectChain } from '@simulacrum/core';
import example from '../src/example/this-is-not-a-test.json';

const ASSETS = new URL('../public/example/', import.meta.url);

describe('the built-in example', () => {
  const r = loadProject(example);

  it('loads in the current format, without notices', () => {
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.migratedFrom).toBeUndefined();
    expect(example.formatVersion).toBe(projectChain.current);
    expect(r.notices).toEqual([]);
  });

  it('carries every medium it names, as recorded', () => {
    for (const m of example.media) {
      const file = new URL(m.file, ASSETS);
      expect(existsSync(file), m.file).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.length, m.file).toBe(m.bytes);
      expect(createHash('sha256').update(bytes).digest('hex'), m.file).toBe(m.hash);
    }
  });

  it('ships attempts that still match what each device plays', () => {
    if (r.status !== 'ok') return;
    const project = r.value;
    const shipped = project.scenes.flatMap((scene) => scene.takes.flatMap((take) => take.recordings.map((rec) => ({ scene, take, rec }))));
    expect(shipped.length).toBeGreaterThan(0);
    for (const { scene, take, rec } of shipped) {
      const file = new URL(rec.file, ASSETS);
      expect(existsSync(file), rec.file).toBe(true);
      const header = JSON.parse(readFileSync(file, 'utf8').split('\n')[0]!);
      expect(header.kind, rec.file).toBe('header');
      expect([header.sceneId, header.takeId, header.deviceId], rec.file).toEqual([scene.id, take.id, rec.deviceId]);
      expect(header.flow, `${rec.file}: the example changed after it was recorded`).toBe(flowFingerprint(createContext(project, scene.id, rec.deviceId), take.id));
    }
  });
});
