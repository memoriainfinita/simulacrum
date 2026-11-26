// SPDX-License-Identifier: GPL-3.0-or-later
// Where media bytes come from: files inside the project archive (`assets/...`).
// In the browser they live in OPFS; the built-in example is served over HTTP.

export interface MediaFiles {
  /** URL usable by <img>, <video> and fetch, or null if the file is missing. */
  url(path: string): Promise<string | null>;
}

/** Files served next to the app (the built-in example). */
export function httpMediaFiles(base: string): MediaFiles {
  return { url: async (path) => new URL(path, base).href };
}

/** Files of a project stored in OPFS, as blob URLs kept for the session. */
export function opfsMediaFiles(projectId: string): MediaFiles {
  const cache = new Map<string, Promise<string | null>>();
  return {
    url(path) {
      let found = cache.get(path);
      if (!found) {
        found = (async () => {
          try {
            let dir = await navigator.storage.getDirectory();
            const parts = ['projects', projectId, ...path.split('/')];
            const name = parts.pop()!;
            for (const p of parts) dir = await dir.getDirectoryHandle(p);
            return URL.createObjectURL(await (await dir.getFileHandle(name)).getFile());
          } catch {
            return null;
          }
        })();
        cache.set(path, found);
      }
      return found;
    },
  };
}
