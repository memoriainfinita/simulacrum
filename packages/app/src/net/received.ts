// SPDX-License-Identifier: GPL-3.0-or-later
// What a device was sent, kept in OPFS under received/<projectId>/: its part
// of each scene (scenes/<id>.json), the media those parts use, and a manifest
// of path → hash written after each file is whole, so a file cut halfway is
// asked for again next time.
import { loadProject, projectChain, type Project } from '@simulacrum/core';
import { opfsHandle, opfsMediaStore, type MediaStore } from '../ports/mediaFiles.ts';
import { projectFiles } from '../ports/projectRules.ts';
import type { FileSink } from './fileStream.ts';

const MANIFEST = 'manifest.json';
export const RECEIVED_ROOT = 'received';

/** Every file a device's part of a scene draws with, the fonts cut for it included. */
export function sliceFiles(slice: Project): string[] {
  return [...projectFiles(slice), ...slice.systems.flatMap((s) => Object.values(s.subsets ?? {}))];
}

/** What the manifest holds that is not in use. */
export const unusedFiles = (manifest: Readonly<Record<string, string>>, used: ReadonlySet<string>): string[] => Object.keys(manifest).filter((path) => !used.has(path));

export class ReceivedProject {
  readonly files: MediaStore;
  private manifest: Record<string, string> = {};
  private loaded: Promise<void> | null = null;

  constructor(readonly projectId: string) {
    this.files = opfsMediaStore(projectId, RECEIVED_ROOT);
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const f = await this.files.read(MANIFEST);
        const data = f ? (JSON.parse(await f.text()) as unknown) : {};
        if (data && typeof data === 'object') this.manifest = Object.fromEntries(Object.entries(data).filter(([, h]) => typeof h === 'string')) as Record<string, string>;
      } catch {
        this.manifest = {};
      }
    })();
    return this.loaded;
  }

  /** sceneId → hash of the part held. */
  scenes(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [path, hash] of Object.entries(this.manifest)) {
      const m = /^scenes\/(.+)\.json$/.exec(path);
      if (m) out[m[1]!] = hash;
    }
    return out;
  }

  /** The files of a transfer this device lacks, or holds with another hash. */
  need(files: readonly { path: string; hash: string }[], changedOnly: boolean): string[] {
    return files.filter((f) => !changedOnly || this.manifest[f.path] !== f.hash).map((f) => f.path);
  }

  /** Writes each file over the one it replaces; the manifest learns it once it is whole. */
  sink(hashes: ReadonlyMap<string, string>): FileSink {
    return {
      open: async (path) => {
        delete this.manifest[path];
        await this.files.remove(path);
        const out = await (await opfsHandle(RECEIVED_ROOT, this.projectId, path, true)).createWritable();
        return {
          write: (bytes) => out.write(bytes as Uint8Array<ArrayBuffer>),
          close: async () => {
            await out.close();
            const hash = hashes.get(path);
            if (hash !== undefined) this.manifest[path] = hash;
          },
          abort: async () => {
            await out.abort().catch(() => {});
            await this.files.remove(path).catch(() => {});
          },
        };
      },
    };
  }

  /**
   * Deletes what no scene held uses any more (a medium replaced, a font cut
   * for other text). With a scene that cannot be read nothing goes: what it
   * uses is not known.
   */
  async sweep(): Promise<void> {
    const used = new Set<string>();
    for (const sceneId of Object.keys(this.scenes())) {
      const slice = await this.scene(sceneId);
      if (!slice) return;
      for (const f of sliceFiles(slice)) used.add(f);
      used.add(`scenes/${sceneId}.json`);
    }
    for (const path of unusedFiles(this.manifest, used)) {
      await this.files.remove(path).catch(() => {});
      delete this.manifest[path];
    }
  }

  async saveManifest(): Promise<void> {
    await this.files.remove(MANIFEST);
    await this.files.write(MANIFEST, new Blob([JSON.stringify(this.manifest)], { type: 'application/json' }));
  }

  /** The device's part of a scene, checked as an actor's slice; null if missing or unreadable. */
  async scene(sceneId: string): Promise<Project | null> {
    try {
      const f = await this.files.read(`scenes/${sceneId}.json`);
      if (!f) return null;
      const r = loadProject(JSON.parse(await f.text()), projectChain, { actorSlice: true });
      return r.status === 'ok' ? r.value : null;
    } catch {
      return null;
    }
  }
}
