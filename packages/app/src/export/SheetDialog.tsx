// SPDX-License-Identifier: GPL-3.0-or-later
// Hoja de escena (board AR): the scene or all of them, the paper, what goes
// in, a preview of the pages and the PDF to download. The thumbnails of the
// screens are drawn with HTML-in-Canvas, so only in Chrome (desktop or Android).
import { render } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { Project } from '@simulacrum/core';
import { t } from '../i18n.ts';
import type { EditorContext } from '../editor/panels.tsx';
import { Modal } from '../editor/popover.tsx';
import { ScreenStill, StillContext, stillBase } from '../editor/thumbnail.tsx';
import { sheetPage, type SheetOptions, type SheetPage } from './sheetModel.ts';
import { sheetPdf, type Paper, type Thumbnail } from './sheetPdf.ts';
import { canDrawElements } from './drawable.ts';

/** Letter where it is the usual paper; A4 elsewhere. */
function defaultPaper(): Paper {
  const region = (navigator.language.split('-')[1] ?? '').toUpperCase();
  return ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PA', 'DO', 'PR', 'SV'].includes(region) ? 'LETTER' : 'A4';
}

const THUMB_H = 600;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

/** Each screen drawn still, as PNG, in a canvas clipped to one pixel. */
async function thumbnails(project: Project, pages: readonly SheetPage[], ctx: EditorContext): Promise<Thumbnail[]> {
  const out: Thumbnail[] = [];
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.className = 'sim-export-render';
  document.body.append(host);
  try {
    for (const page of pages) {
      const scene = project.scenes.find((s) => s.id === page.sceneId)!;
      for (const s of page.screens) {
        const device = project.devices.find((d) => d.id === s.deviceId);
        const screen = scene.participants.find((p) => p.deviceId === s.deviceId)?.screens.find((x) => x.id === s.screenId);
        const base = device ? stillBase(project, scene.id, device.id, ctx.packFor(device.profile.systemId, device.type), ctx.files) : null;
        if (!device || !screen || !base) continue;
        const height = THUMB_H;
        const width = Math.max(2, Math.round((THUMB_H * device.profile.width) / device.profile.height));
        const canvas = document.createElement('canvas');
        canvas.setAttribute('content', 'drawable');
        canvas.width = width;
        canvas.height = height;
        canvas.style.cssText = `width:${width}px;height:${height}px`;
        const box = document.createElement('div');
        box.setAttribute('drawable', '');
        box.style.cssText = `position:relative;width:${width}px;height:${height}px;overflow:hidden`;
        canvas.append(box);
        host.replaceChildren(canvas);
        render(
          <StillContext.Provider value={base}>
            <ScreenStill screen={screen} width={width} height={height} />
          </StillContext.Provider>,
          box,
        );
        for (let i = 0; i < 4; i++) {
          await nextFrame();
          await Promise.allSettled([...box.querySelectorAll('img')].map((img) => (img.complete ? Promise.resolve() : img.decode())));
        }
        await document.fonts.ready;
        await new Promise<void>((resolve) => {
          canvas.addEventListener(
            'paint',
            () => {
              const g = canvas.getContext('2d') as CanvasRenderingContext2D & { drawElementImage(el: Element, x: number, y: number): void };
              g.drawElementImage(box, 0, 0);
              resolve();
            },
            { once: true },
          );
          (canvas as HTMLCanvasElement & { requestPaint(): void }).requestPaint();
        });
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
        render(null, box);
        if (blob) out.push({ sceneId: scene.id, deviceId: s.deviceId, screenId: s.screenId, png: await blob.arrayBuffer(), width, height });
      }
    }
  } finally {
    host.remove();
  }
  return out;
}

export function SheetDialog({ ctx, onClose }: { ctx: EditorContext; onClose: () => void }) {
  const project = ctx.store.project.value;
  const scene = ctx.store.scene.value;
  const x = t.ex;
  const chrome = canDrawElements();
  const [all, setAll] = useState(false);
  const [paper, setPaper] = useState<Paper>(defaultPaper);
  const [options, setOptions] = useState<SheetOptions>({ devices: true, signals: true, variables: true, takes: true, screens: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pages = useMemo(() => (all ? project.scenes : [scene]).map((s) => sheetPage(project, s.id, options, t)), [project, scene, all, options]);

  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const thumbs = options.screens && chrome ? await thumbnails(project, pages, ctx) : [];
      const blob = await sheetPdf(pages, paper, t.locale, t, thumbs);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${x.sheetHeading} · ${all ? project.name : scene.name}.pdf`.replace(/[\\/:*?"<>|]+/g, '-');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key: keyof SheetOptions) => setOptions({ ...options, [key]: !options[key] });

  return (
    <Modal label={x.sheetHeading} onClose={onClose} wide>
      <div class="sim-scenesheet" data-sheet>
        <div class="sim-scenesheet-side">
          <h2>{x.sheetHeading}</h2>
          <fieldset class="sim-export-choice">
            <legend>{x.scene}</legend>
            <div class="sim-export-seg" role="radiogroup" aria-label={x.scene}>
              <label>
                <input type="radio" name="sim-sheet-scope" checked={!all} onChange={() => setAll(false)} />
                <span>{scene.name}</span>
              </label>
              <label>
                <input type="radio" name="sim-sheet-scope" checked={all} onChange={() => setAll(true)} />
                <span>{x.all}</span>
              </label>
            </div>
          </fieldset>
          <fieldset class="sim-export-choice">
            <legend>{x.paper}</legend>
            <div class="sim-export-seg" role="radiogroup" aria-label={x.paper}>
              {(['A4', 'LETTER'] as const).map((p) => (
                <label key={p}>
                  <input type="radio" name="sim-scenesheet-paper" checked={paper === p} onChange={() => setPaper(p)} />
                  <span>{p === 'A4' ? x.a4 : x.letter}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset class="sim-export-choice">
            <legend>{x.include}</legend>
            {(['devices', 'signals', 'variables', 'takes', 'screens'] as const).map((key) => (
              <label key={key} class="sim-check" title={key === 'screens' && !chrome ? x.screensChromeOnly : undefined}>
                <input type="checkbox" checked={options[key] && (key !== 'screens' || chrome)} disabled={key === 'screens' && !chrome} onChange={() => toggle(key)} />
                <span>{x.inc[key]}</span>
              </label>
            ))}
          </fieldset>
          <div class="sim-modal-actions">
            <button type="button" class="sim-button" onClick={onClose}>
              {t.cancel}
            </button>
            <button type="button" class="sim-button sim-primary" disabled={busy} onClick={() => void download()} data-download>
              {busy ? x.making : x.downloadPdf}
            </button>
          </div>
          {failed && (
            <p class="sim-hint sim-bad" role="status">
              {x.failed}
            </p>
          )}
        </div>
        <div class="sim-scenesheet-preview" aria-label={x.preview} role="region">
          {pages.map((page) => (
            <article key={page.sceneId} class="sim-scenesheet-paper" lang={t.locale}>
              <h3>{page.title}</h3>
              {page.fiction && <p class="sim-scenesheet-fiction">{page.fiction}</p>}
              {page.tables.map((table) => (
                <section key={table.id}>
                  <h4>{table.heading}</h4>
                  <table>
                    <thead>
                      <tr>
                        {table.columns.map((c) => (
                          <th key={c} scope="col">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, i) => (
                        <tr key={i}>
                          {row.map((cell, j) => (
                            <td key={j} class={table.mono.includes(j) ? 'sim-mono' : undefined}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {table.note && <p class="sim-scenesheet-fiction">{table.note}</p>}
                </section>
              ))}
              {page.screens.length > 0 && chrome && (
                <section>
                  <h4>{x.h.screens}</h4>
                  <p class="sim-scenesheet-fiction">{page.screens.map((s) => `${s.name} · ${s.device}`).join(', ')}</p>
                </section>
              )}
            </article>
          ))}
        </div>
      </div>
    </Modal>
  );
}
