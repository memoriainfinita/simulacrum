// SPDX-License-Identifier: GPL-3.0-or-later
// The ProRes encoder (ffmpeg.wasm's core, about 30 MB) at a fixed path,
// ffmpeg/, outside the bundle: the service worker does not precache it (every
// device would download it) and keeps it the first time it is used, like the
// packs' fonts. Served from node_modules in development, copied on build.
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

export const FFMPEG_FILES = ['ffmpeg-core.js', 'ffmpeg-core.wasm'] as const;

/** Packages the app carries outside the bundle, for the licences file. */
export const CARRIED_PACKAGES = ['@ffmpeg/core'];

/** The package's folder, from its entry: not every package exports its package.json. */
export function packageDir(name: string): string {
  let dir = dirname(createRequire(import.meta.url).resolve(name));
  for (;;) {
    const file = join(dir, 'package.json');
    if (existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name === name) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`No package folder for ${name}`);
    dir = up;
  }
}

const coreDir = () => join(packageDir('@ffmpeg/core'), 'dist', 'esm');

export function ffmpegCore(): Plugin {
  return {
    name: 'simulacrum-ffmpeg',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.replace(/[?#].*$/, '').match(/\/ffmpeg\/([^/]+)$/)?.[1];
        if (!name || !(FFMPEG_FILES as readonly string[]).includes(name)) return next();
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        createReadStream(join(coreDir(), name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of FFMPEG_FILES) this.emitFile({ type: 'asset', fileName: `ffmpeg/${name}`, source: readFileSync(join(coreDir(), name)) });
    },
  };
}
