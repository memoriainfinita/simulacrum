// SPDX-License-Identifier: GPL-3.0-or-later
// The ProRes encoder's corresponding source and licences (build/ffmpeg/):
// everything it was built from goes next to it, and the notices are there.
import { describe, expect, it } from 'vitest';
import { FFMPEG_FILES, sourceFiles, sourceIndex } from '../build/ffmpeg-plugin.ts';
import { ffmpegEntries } from '../build/licenses-plugin.ts';

describe('ffmpeg.wasm core source', () => {
  const files = sourceFiles();
  const paths = files.map((f) => f.path);

  it('carries the recipe and every source, not the built core', () => {
    for (const p of ['Dockerfile', 'build.sh', 'ffmpeg-5.1.4.tar.xz', 'wasm/LICENSE', 'wasm/src/bind/ffmpeg/bind.js', 'wasm/src/fftools/ffmpeg.c', 'dist/BUILD.txt']) expect(paths).toContain(p);
    for (const name of FFMPEG_FILES) expect(paths).not.toContain(`dist/${name}`);
  });

  it('was built without GPL parts', async () => {
    const { readFileSync } = await import('node:fs');
    const build = readFileSync(files.find((f) => f.path === 'dist/BUILD.txt')!.file, 'utf8');
    expect(build).toMatch(/#define CONFIG_GPL 0/);
    expect(build).toMatch(/#define CONFIG_NONFREE 0/);
    expect(build).not.toMatch(/--enable-gpl/);
  });

  it('lists the files and how to build them again', () => {
    const text = sourceIndex(files);
    expect(text).toMatch(/LGPL-2\.1-or-later/);
    expect(text).toMatch(/source\/ffmpeg-5\.1\.4\.tar\.xz/);
    expect(text).toMatch(/docker buildx build -o dist \./);
  });

  it('gives each part its licence text, and FFmpeg says where its source is', () => {
    const entries = ffmpegEntries();
    expect(entries.map((e) => e.license)).toEqual(['LGPL-2.1-or-later', 'MIT', 'MIT', 'MIT']);
    for (const e of entries) expect(e.text.length).toBeGreaterThan(200);
    expect(entries[0]!.text).toMatch(/ffmpeg\/SOURCE\.txt/);
    expect(entries[0]!.text).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE/);
  });
});
