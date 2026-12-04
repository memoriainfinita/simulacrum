// SPDX-License-Identifier: GPL-3.0-or-later
// The ProRes encoder (simulacrum's own ffmpeg.wasm core, built from
// build/ffmpeg/) at a fixed path, ffmpeg/, outside the bundle: the service
// worker does not precache it (every device would download it) and keeps it
// the first time it is used, like the packs' fonts. Next to it, under
// ffmpeg/source/, the source it was built from (GPL-3.0 §6 d, LGPL-2.1 §6):
// FFmpeg's release tarball, ffmpeg.wasm's bindings and the build script.
// Served from build/ffmpeg/ in development, copied on build.
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export const FFMPEG_FILES = ['ffmpeg-core.js', 'ffmpeg-core.wasm'] as const;

/** build/ffmpeg/: the recipe, the sources and, in dist/, what it built. */
export const FFMPEG_DIR = join(dirname(fileURLToPath(import.meta.url)), 'ffmpeg');
const coreDir = join(FFMPEG_DIR, 'dist');

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

/** Every file of the corresponding source, by its path under ffmpeg/source/: the folder without the built core. */
export function sourceFiles(dir = FFMPEG_DIR): { path: string; file: string }[] {
  return listFiles(dir)
    .map((file) => ({ path: relative(dir, file).replaceAll('\\', '/'), file }))
    .filter(({ path }) => !FFMPEG_FILES.some((name) => path === `dist/${name}`))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** ffmpeg/SOURCE.txt: what the encoder is, where its source is and how to build it again. */
export function sourceIndex(files: { path: string }[]): string {
  return [
    'The ProRes encoder of simulacrum (ffmpeg/ffmpeg-core.js and ffmpeg/ffmpeg-core.wasm)',
    'is FFmpeg 5.1.4, LGPL-2.1-or-later, built to WebAssembly with the bindings of',
    'ffmpeg.wasm (MIT) and the runtime of Emscripten 3.1.40 (MIT). Its complete',
    'corresponding source is in ffmpeg/source/, next to this file:',
    '',
    ...files.map(({ path }) => `  source/${path}`),
    '',
    'To build it again, in source/: docker buildx build -o dist .',
    'source/dist/BUILD.txt lists the configuration it was built with.',
    '',
  ].join('\n');
}

export function ffmpegCore(): Plugin {
  return {
    name: 'simulacrum-ffmpeg',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.replace(/[?#].*$/, '').match(/\/ffmpeg\/([^/]+)$/)?.[1];
        if (!name || !(FFMPEG_FILES as readonly string[]).includes(name)) return next();
        res.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        createReadStream(join(coreDir, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of FFMPEG_FILES) this.emitFile({ type: 'asset', fileName: `ffmpeg/${name}`, source: readFileSync(join(coreDir, name)) });
      const files = sourceFiles();
      for (const { path, file } of files) this.emitFile({ type: 'asset', fileName: `ffmpeg/source/${path}`, source: readFileSync(file) });
      this.emitFile({ type: 'asset', fileName: 'ffmpeg/SOURCE.txt', source: sourceIndex(files) });
    },
  };
}
