// SPDX-License-Identifier: GPL-3.0-or-later
// URL of a project medium for <img> and <video>, resolved once per file.
import { useEffect, useState } from 'preact/hooks';
import type { EngineContext } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';

export function useMediaUrl(ctx: EngineContext, files: MediaFiles, mediaId: string | undefined): string | null {
  const file = mediaId ? ctx.media.get(mediaId)?.file : undefined;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    let live = true;
    void files.url(file).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [file, files]);
  return url;
}
