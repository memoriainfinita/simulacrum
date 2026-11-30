// SPDX-License-Identifier: GPL-3.0-or-later
// How a medium looks in the library and in the Inspector: the image itself, a
// video's first frame, a sound's waveform, "Aa" in the font.
import { useEffect, useState } from 'preact/hooks';
import type { Media } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { cachePath, type MediaFiles, type MediaStore } from '../ports/mediaFiles.ts';
import type { EditorContext } from './panels.tsx';
import { probeFile } from './probe.ts';

/** A file's URL, or null while it loads or when it is missing. */
export function useFileUrl(files: MediaFiles, path: string | null): { url: string | null; missing: boolean } {
  const [state, setState] = useState<{ path: string | null; url: string | null }>({ path: null, url: null });
  useEffect(() => {
    if (path === null) return;
    let gone = false;
    void files.url(path).then((url) => !gone && setState({ path, url }));
    return () => {
      gone = true;
    };
  }, [files, path]);
  const ready = state.path === path;
  return { url: ready ? state.url : null, missing: ready && state.url === null };
}

const families = new Map<string, Promise<string | null>>();

/** Loads a font medium under a family of its own, once per file. */
function useFontFamily(files: MediaFiles, m: Media): string | null {
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    let found = families.get(m.file);
    if (!found) {
      found = files.url(m.file).then(async (url) => {
        if (!url) return null;
        const name = `sim-media-${families.size}`;
        const face = new FontFace(name, `url(${url})`);
        await face.load();
        document.fonts.add(face);
        return name;
      }).catch(() => null);
      families.set(m.file, found);
    }
    let gone = false;
    void found.then((f) => !gone && setFamily(f));
    return () => {
      gone = true;
    };
  }, [m.file]);
  return family;
}

const waveforms = new Map<string, Promise<number[] | null>>();

/** A sound's waveform from the cache; made from the file and kept the first time (the example's sounds). */
function loadPeaks(files: MediaStore, file: string): Promise<number[] | null> {
  let found = waveforms.get(file);
  if (!found) {
    found = (async () => {
      const cached = await files.read(cachePath(file, 'peaks'));
      if (cached) {
        const p = JSON.parse(await cached.text()) as unknown;
        return Array.isArray(p) ? p.filter((x): x is number => typeof x === 'number') : null;
      }
      const source = await files.read(file);
      if (!source) return null;
      const probe = await probeFile(source, 'sound');
      if (!probe.peaks) return null;
      await files.write(cachePath(file, 'peaks'), new Blob([JSON.stringify(probe.peaks)], { type: 'application/json' })).catch(() => {});
      return probe.peaks;
    })().catch(() => null);
    waveforms.set(file, found);
  }
  return found;
}

function usePeaks(files: MediaStore, file: string | null): number[] | null {
  const [peaks, setPeaks] = useState<{ file: string; peaks: number[] | null } | null>(null);
  useEffect(() => {
    if (file === null) return;
    let gone = false;
    void loadPeaks(files, file).then((p) => !gone && setPeaks({ file, peaks: p }));
    return () => {
      gone = true;
    };
  }, [files, file]);
  return peaks?.file === file ? peaks.peaks : null;
}

/** Bars of the waveform; a flat line until it is known. */
function Waveform({ peaks }: { peaks: number[] | null }) {
  // Drawn to the loudest bar, so a quiet sound still shows its shape.
  const loudest = Math.max(0.01, ...(peaks ?? []));
  const bars = peaks && peaks.length > 0 ? peaks.map((p) => p / loudest) : [0];
  const w = 100 / bars.length;
  return (
    <svg class="sim-waveform" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      {bars.map((p, i) => {
        const h = Math.max(1, p * 38);
        return <rect key={i} x={i * w + w * 0.15} y={20 - h / 2} width={w * 0.7} height={h} rx={0.4} />;
      })}
    </svg>
  );
}

function FontSample({ files, media, text }: { files: MediaFiles; media: Media; text: string }) {
  const family = useFontFamily(files, media);
  return (
    <span class="sim-font-sample" style={family ? { fontFamily: `"${family}"` } : undefined}>
      {text}
    </span>
  );
}

/** The card's picture. */
export function MediaThumb({ ctx, media }: { ctx: EditorContext; media: Media }) {
  const files = ctx.files;
  const source = useFileUrl(files, media.kind === 'image' ? media.file : media.kind === 'video' ? cachePath(media.file, 'thumb') : null);
  const peaks = usePeaks(files, media.kind === 'sound' ? media.file : null);
  if (media.kind === 'image') return source.missing ? <span class="sim-media-missing">{t.missingFile}</span> : source.url ? <img src={source.url} alt="" loading="lazy" decoding="async" /> : null;
  if (media.kind === 'video') return source.url ? <img src={source.url} alt="" loading="lazy" decoding="async" /> : <VideoFrame files={files} media={media} />;
  if (media.kind === 'sound') return <Waveform peaks={peaks} />;
  return <FontSample files={files} media={media} text="Aa" />;
}

/** A video without a cached frame (the example's): its first frame, from the file. */
function VideoFrame({ files, media }: { files: MediaFiles; media: Media }) {
  const { url, missing } = useFileUrl(files, media.file);
  if (missing) return <span class="sim-media-missing">{t.missingFile}</span>;
  return url ? <video src={`${url}#t=0.1`} muted playsInline preload="metadata" aria-hidden="true" tabIndex={-1} /> : null;
}

/** The Inspector's preview: the image, the video and the sound with their controls, the font with a sample. */
export function MediaPreview({ ctx, media }: { ctx: EditorContext; media: Media }) {
  const { url, missing } = useFileUrl(ctx.files, media.file);
  const peaks = usePeaks(ctx.files, media.kind === 'sound' ? media.file : null);
  if (missing) return <p class="sim-media-missing" role="status">{t.missingFile}</p>;
  if (!url) return <div class="sim-media-preview" />;
  return (
    <div class="sim-media-preview" data-kind={media.kind}>
      {media.kind === 'image' && <img src={url} alt={media.name} />}
      {media.kind === 'video' && <video src={url} controls muted playsInline preload="metadata" aria-label={media.name} />}
      {media.kind === 'sound' && (
        <>
          <Waveform peaks={peaks} />
          <audio src={url} controls preload="metadata" aria-label={media.name} />
        </>
      )}
      {media.kind === 'font' && <FontSample files={ctx.files} media={media} text={t.fontSample} />}
    </div>
  );
}
