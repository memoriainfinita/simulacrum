// SPDX-License-Identifier: GPL-3.0-or-later
// The media library (boards P and M4): filters, search, the space the files
// take, importing with the button or by dropping files, and the media as
// cards. Selecting one shows it in the Inspector. Filters are a side list when
// the panel is wide and chips when it is narrow (container query).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { moveToTrash, type Media } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { filesInUse, type StoredFile } from '../ports/mediaFiles.ts';
import { clockTime } from './words.ts';
import { filterMedia, formatBytes, mediaUseCounts, type MediaFilter } from './dataModel.ts';
import { ACCEPT, importFiles, type ImportDeps, type ImportReport } from './mediaImport.ts';
import { MediaThumb } from './mediaView.tsx';
import type { EditorContext } from './panels.tsx';
import { freeBytes, persistOnce, probeFile } from './probe.ts';
import type { EditorStore } from './store.ts';

const FILTERS: MediaFilter[] = ['all', 'image', 'video', 'sound', 'font', 'unused'];

export function importDeps(ctx: EditorContext): ImportDeps {
  return { store: ctx.store, files: ctx.files, probe: probeFile, freeBytes, persist: persistOnce };
}

/** Sizes of the files in this browser: the example's media do not carry their size in the project. */
export function useFileSizes(ctx: EditorContext): Map<string, number> {
  const project = ctx.store.project.value;
  const [files, setFiles] = useState<StoredFile[]>([]);
  useEffect(() => {
    let gone = false;
    ctx.files.list('assets').then(
      (list) => !gone && setFiles(list),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [project.media]);
  return useMemo(() => new Map(files.map((f) => [f.path, f.size])), [files]);
}

export const mediaBytes = (m: Media, sizes: Map<string, number>): number | undefined => m.bytes ?? sizes.get(m.file);

/** The line under a medium's name: size and weight, or duration and weight. */
export function mediaFacts(m: Media, sizes: Map<string, number>): string {
  const bytes = mediaBytes(m, sizes);
  const parts: string[] = [];
  if (m.kind === 'font') parts.push(t.mediaKind['font']!);
  if (m.width !== undefined && m.height !== undefined) parts.push(`${m.width} × ${m.height}`);
  if (m.durationUs !== undefined) parts.push(clockTime(m.durationUs));
  if (bytes !== undefined) parts.push(formatBytes(bytes));
  return parts.join(' · ');
}

/** "Eliminar": to the project's trash, one step of the history. */
export function trashMedia(store: EditorStore, mediaId: string): boolean {
  return store.apply(moveToTrash(store.project.peek(), { kind: 'media', mediaId }, store.ids.next(), new Date().toISOString()));
}

export function reportLines(report: ImportReport, names: (id: string) => string): string[] {
  const lines: string[] = [];
  if (report.added.length > 0) lines.push(t.imported(report.added.length));
  for (const r of report.rejected) {
    if (r.reason === 'space') lines.push(t.rejected.space(r.name, formatBytes(r.missingBytes ?? 0)));
    else if (r.reason === 'kind') lines.push(t.rejected.kind(r.name, ''));
    else lines.push(t.rejected[r.reason](r.name));
  }
  for (const d of report.duplicates) lines.push(t.duplicateOf(d.name, names(d.mediaId)));
  for (const n of report.noDuration) lines.push(t.noDuration(n));
  return lines;
}

export function MediaPanel({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const project = store.project.value;
  const selection = store.selection.value;
  const selectedId = selection?.kind === 'media' ? selection.mediaId : null;
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const uses = useMemo(() => mediaUseCounts(project), [project]);
  const sizes = useFileSizes(ctx);
  const shown = filterMedia(project.media, filter, query, uses);
  const total = useMemo(() => {
    const used = filesInUse(project);
    let sum = 0;
    for (const [path, size] of sizes) if (used.has(path)) sum += size;
    return sum;
  }, [sizes, project]);

  const count = (f: MediaFilter) => filterMedia(project.media, f, '', uses).length;

  const run = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    setBusy(true);
    setReport(null);
    try {
      const r = await importFiles(importDeps(ctx), files);
      const name = (id: string) => store.project.peek().media.find((m) => m.id === id)?.name ?? id;
      setReport(reportLines(r, name));
      const pick = r.added.at(-1) ?? r.duplicates[0]?.mediaId;
      if (pick) store.select({ kind: 'media', mediaId: pick });
    } finally {
      setBusy(false);
    }
  };

  const focusCard = (id: string) => requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-media="${CSS.escape(id)}"]`)?.focus());

  const onGridKey = (e: KeyboardEvent) => {
    const cards = [...(grid.current?.querySelectorAll<HTMLElement>('[data-media]') ?? [])];
    const i = cards.findIndex((c) => c === document.activeElement);
    if (i < 0) return;
    const id = cards[i]!.dataset['media']!;
    if (e.key === 'Delete') {
      e.preventDefault();
      if ((uses.get(id)?.count ?? 0) > 0) setConfirm(id);
      else trashMedia(store, id);
      return;
    }
    // Columns of the grid as it is laid out now.
    const columns = cards.filter((c) => c.offsetTop === cards[0]!.offsetTop).length || 1;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -i, End: cards.length - 1 - i }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = cards[Math.max(0, Math.min(cards.length - 1, i + step))]!;
    store.select({ kind: 'media', mediaId: next.dataset['media']! });
    next.focus();
  };

  const confirmMedia = confirm ? project.media.find((m) => m.id === confirm) : undefined;
  const confirmUses = confirm ? uses.get(confirm) : undefined;
  // The card that takes Tab: the selected one, or the first.
  const tabStop = shown.some((m) => m.id === selectedId) ? selectedId : shown[0]?.id;

  return (
    <div
      class="sim-media"
      data-dragging={dragging || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void run([...(e.dataTransfer?.files ?? [])]);
      }}
    >
      <div class="sim-media-layout">
      <nav class="sim-media-filters" aria-label={t.mediaFilters}>
        {FILTERS.map((f) => (
          <button key={f} type="button" class="sim-media-filter" aria-pressed={filter === f} data-filter={f} onClick={() => setFilter(f)}>
            {f === 'unused' && <span class="sim-unused-dot" aria-hidden="true" />}
            <span>{f === 'all' ? t.mediaAll : f === 'unused' ? t.mediaUnused : t.mediaKinds[f]}</span>
            <span class="sim-media-count">{count(f)}</span>
          </button>
        ))}
      </nav>
      <section class="sim-media-main" aria-label={t.mediaList}>
        <div class="sim-media-bar">
          <input type="search" class="sim-input" placeholder={t.searchMedia} aria-label={t.searchMedia} value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          <span class="sim-media-total" title={t.mediaTotal(formatBytes(total))} aria-label={t.mediaTotal(formatBytes(total))}>
            {formatBytes(total)}
          </span>
          <button type="button" class="sim-button sim-primary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? t.importing : t.importMedia}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            data-import
            onChange={(e) => {
              const el = e.target as HTMLInputElement;
              const files = [...(el.files ?? [])];
              el.value = '';
              void run(files);
            }}
          />
        </div>
        {report && report.length > 0 && (
          <div role="status" class="sim-notice sim-media-report">
            <ul>
              {report.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            <button type="button" class="sim-link" aria-label={t.dismiss} onClick={() => setReport(null)}>
              ×
            </button>
          </div>
        )}
        {confirmMedia && (
          <div role="alertdialog" aria-label={t.mediaDelete} class="sim-confirm sim-media-confirm">
            <p>
              {confirmMedia.name}: {t.mediaDeleteUsed(confirmUses?.count ?? 0, confirmUses?.scenes.size ?? 0)}
            </p>
            <div class="sim-inspector-actions">
              <button
                type="button"
                class="sim-button sim-danger"
                ref={(b) => b?.focus()}
                onClick={() => {
                  trashMedia(store, confirmMedia.id);
                  setConfirm(null);
                }}
              >
                {t.deleteConfirm}
              </button>
              <button
                type="button"
                class="sim-button"
                onClick={() => {
                  setConfirm(null);
                  focusCard(confirmMedia.id);
                }}
              >
                {t.cancel}
              </button>
            </div>
          </div>
        )}
        {project.media.length === 0 ? (
          <p class="sim-empty">{dragging ? t.dropHere : t.mediaEmpty}</p>
        ) : shown.length === 0 ? (
          <p class="sim-empty">{t.mediaNoMatch}</p>
        ) : (
          <div ref={grid} class="sim-media-grid" role="listbox" aria-label={t.mediaList} onKeyDown={onGridKey}>
            {shown.map((m) => {
              const unused = !uses.has(m.id);
              const timed = m.kind === 'sound' || m.kind === 'video';
              return (
                <div
                  key={m.id}
                  role="option"
                  class="sim-media-card"
                  data-media={m.id}
                  aria-selected={m.id === selectedId}
                  tabIndex={m.id === tabStop ? 0 : -1}
                  onClick={() => store.select({ kind: 'media', mediaId: m.id })}
                  onFocus={() => {
                    if (selectedId !== m.id && grid.current?.contains(document.activeElement)) store.select({ kind: 'media', mediaId: m.id });
                  }}
                >
                  <div class="sim-media-thumb">
                    <MediaThumb ctx={ctx} media={m} />
                    <span class="sim-media-badge">{t.mediaKind[m.kind]}</span>
                    {unused && <span class="sim-unused-dot sim-media-unused" title={t.mediaUnused} />}
                  </div>
                  <div class="sim-media-name">
                    <span title={m.name}>{m.name}</span>
                    <span class="sim-hint">
                      {mediaFacts(m, sizes)}
                      {timed && m.durationUs === undefined && ` · ${t.noDurationShort}`}
                    </span>
                    {unused && <span class="sim-visually-hidden">, {t.mediaUnused}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {dragging && project.media.length > 0 && (
          <p class="sim-media-drop" aria-hidden="true">
            {t.dropHere}
          </p>
        )}
      </section>
      </div>
    </div>
  );
}
