// SPDX-License-Identifier: GPL-3.0-or-later
// Writes third-party-licenses.txt next to the app: each package whose code
// ends up in the bundle, with its version, its licence and the text of its
// licence file. Settings links to it ("Licencias de terceros"). Only on build:
// in development the link finds nothing.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { FFMPEG_DIR } from './ffmpeg-plugin.ts';

/** The package folder of a module inside node_modules (pnpm's layout included), or null for the app's own code. */
export function packageRoot(id: string): string | null {
  const path = id.replace(/\\/g, '/').replace(/[?#].*$/, '').replace(/^\0/, '');
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const rest = path.slice(at + '/node_modules/'.length).split('/');
  const name = rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
  return name ? `${path.slice(0, at)}/node_modules/${name}` : null;
}

/** The fonts the app carries for its system packs: one folder each, with its licence file. */
export function fontEntries(dir: string): { name: string; version: string; license: string; text: string }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const root = join(dir, d.name);
      const file = readdirSync(root).find((f) => /^(ofl|licen[cs]e)(\.(md|txt))?$/i.test(f));
      const text = file ? readFileSync(join(root, file), 'utf8').trim() : '';
      const license = /SIL Open Font License, Version 1\.1/.test(text) ? 'OFL-1.1' : 'UNKNOWN';
      return { name: `font ${d.name}`, version: '', license, text };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The ProRes encoder, carried outside the bundle: FFmpeg and what it was built with, and where its source is. */
export function ffmpegEntries(dir = FFMPEG_DIR): { name: string; version: string; license: string; text: string }[] {
  const read = (path: string) => readFileSync(join(dir, path), 'utf8').trim();
  const where = 'Corresponding source: ffmpeg/SOURCE.txt, next to this file.';
  return [
    { name: 'FFmpeg', version: '5.1.4', license: 'LGPL-2.1-or-later', text: [where, read('licenses/FFmpeg-LICENSE.md'), read('licenses/FFmpeg-COPYING.LGPLv2.1')].join('\n\n') },
    { name: 'ffmpeg.wasm bindings', version: '0.12.10', license: 'MIT', text: [where, read('wasm/LICENSE')].join('\n\n') },
    { name: 'Emscripten runtime', version: '3.1.40', license: 'MIT', text: read('dist/licenses/Emscripten-LICENSE') },
    { name: 'musl libc (in Emscripten)', version: '', license: 'MIT', text: read('dist/licenses/musl-COPYRIGHT') },
  ];
}

export function licenses(): Plugin {
  let publicDir = '';
  return {
    name: 'simulacrum-licenses',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle() {
      const roots = new Set<string>();
      for (const id of this.getModuleIds()) {
        const root = packageRoot(id);
        if (root) roots.add(root);
      }
      const entries = [...roots]
        .map((root) => {
          const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; version: string; license?: string; author?: string | { name?: string } };
          const file = existsSync(root) ? readdirSync(root).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f)) : undefined;
          const text = file ? readFileSync(join(root, file), 'utf8').trim() : '';
          return { name: pkg.name, version: pkg.version, license: pkg.license ?? 'UNKNOWN', text };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      // Carried outside the bundle (the ProRes encoder), with its licences all the same.
      entries.push(...ffmpegEntries());
      entries.push(...fontEntries(join(publicDir, 'fonts')));
      const body = [
        'simulacrum includes the following third-party software.',
        '',
        ...entries.flatMap((e) => ['='.repeat(72), `${[e.name, e.version].filter(Boolean).join(' ')} (${e.license})`, '='.repeat(72), e.text || '(no licence file in the package)', '']),
      ].join('\n');
      this.emitFile({ type: 'asset', fileName: 'third-party-licenses.txt', source: body });
    },
  };
}
