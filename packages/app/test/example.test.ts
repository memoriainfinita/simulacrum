// SPDX-License-Identifier: GPL-3.0-or-later
// The built-in example, "This Is Not a Test": it loads in the current format,
// with no broken reference, and every medium it names is in public/example.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadProject, projectChain } from '@simulacrum/core';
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
});
