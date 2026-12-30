// SPDX-License-Identifier: GPL-3.0-or-later
// The Project menu (board L) and what the editor says about the project
// (board U). The project lives in this browser and saves itself; a
// .simulacrum file is for taking it elsewhere and bringing others in.
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { moveToTrash } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { ARCHIVE_ACCEPT, pickFiles } from '../ports/files.ts';
import { duplicateProject } from '../ports/projects.ts';
import { comboFor, comboLabel, matches } from '../system/shortcuts.ts';
import { describeImport, failure, exportToFile, importFiles } from '../home/importing.ts';
import { NewProjectDialog } from '../home/NewProjectDialog.tsx';
import { SettingsView } from '../settings/SettingsView.tsx';
import type { EditorContext } from './panels.tsx';
import { focusAfterModal, Modal, usePopover } from './popover.tsx';
import { TrashDialog } from './TrashDialog.tsx';
import { DevicesDialog } from './DevicesDialog.tsx';
import { playDemo } from './demo.ts';
import { exportRequest } from '../export/ExportLayer.tsx';
import { canDrawElements } from '../export/drawable.ts';

/** A line about the last thing done from the menu (an export, an import). */
const message = signal<{ lines: string[]; failed: boolean } | null>(null);

const editorUrl = (id: string) => `?editor&project=${encodeURIComponent(id)}`;

type Dialog = 'new' | 'trash' | 'settings' | 'devices';

/**
 * The project dialog open now. It lives here, not in the menu that opened it:
 * the Project menu (PC) and Más (phone) come and go with the layout, and a
 * dialog must not close, nor lose what is typed in it, when the window crosses
 * from one to the other.
 */
export const projectDialog = signal<Dialog | null>(null);
/** The scene Dispositivos opens on, when it is opened for one (the scenes menu's Enviar). */
export const devicesScene = signal<string | null>(null);

/** Where focus goes when a project dialog closes: the way into the Project items in the layout shown now. */
const PROJECT_ENTRY = '[data-project-entry]';

export interface ProjectActions {
  run(id: ProjectItemId): Promise<void>;
}

export type ProjectItemId = 'home' | 'new' | 'open' | 'duplicate' | 'export' | 'import' | 'devices' | 'sheet' | 'video' | 'trash' | 'settings';

/** The menu's items in order; some need the project kept in this browser, one needs HTML-in-Canvas (Chrome). */
export const PROJECT_ITEMS: { id: ProjectItemId; shortcut?: string; stored?: boolean; chrome?: boolean }[] = [
  { id: 'home' },
  { id: 'new', stored: true },
  { id: 'open', shortcut: 'open', stored: true },
  { id: 'duplicate', stored: true },
  { id: 'export', stored: true },
  { id: 'import', stored: true },
  { id: 'devices' },
  { id: 'sheet' },
  { id: 'video', chrome: true },
  { id: 'trash' },
  { id: 'settings' },
];

function useProjectActions(ctx: EditorContext): ProjectActions {
  const id = ctx.store.project.value.id;
  /** What is not saved yet is, or it is said: leaving, copying or exporting without it would lose it. */
  const saved = async () => {
    if (await ctx.store.flush()) return true;
    message.value = { lines: [t.proj.notSaved], failed: true };
    return false;
  };
  const leave = async (url: string) => {
    if (await saved()) location.assign(url);
  };
  const open = async () => {
    const files = await pickFiles(ARCHIVE_ACCEPT, false);
    if (files.length === 0) return;
    const [report] = await importFiles(files);
    if (report?.result.status === 'ok') await leave(editorUrl(report.result.id));
    else if (report) message.value = { lines: [describeImport(report)], failed: true };
  };
  return {
    async run(item) {
      message.value = null;
      try {
        switch (item) {
          case 'home':
            return await leave('./');
          case 'new':
          case 'trash':
          case 'settings':
          case 'devices':
            projectDialog.value = item;
            return;
          case 'sheet':
            exportRequest.value = { kind: 'sheet' };
            return;
          case 'video':
            exportRequest.value = { kind: 'video', video: {} };
            return;
          case 'open':
            return await open();
          case 'duplicate':
            if (await saved()) await leave(editorUrl(await duplicateProject(id)));
            return;
          case 'export': {
            if (!(await saved())) return;
            const missing = await exportToFile(id);
            message.value = { lines: [missing.length > 0 ? t.proj.exportedWithout(missing.length) : t.proj.exported], failed: false };
            return;
          }
          case 'import': {
            const files = await pickFiles(ARCHIVE_ACCEPT, true);
            if (files.length === 0) return;
            const reports = await importFiles(files);
            message.value = { lines: reports.map(describeImport), failed: reports.some((r) => r.result.status !== 'ok') };
            return;
          }
        }
      } catch (e) {
        message.value = { lines: [failure(e)], failed: true };
      }
    },
  };
}

/** The open project dialog, drawn once by the editor's frame, outside both layouts. */
export function ProjectDialogs({ ctx }: { ctx: EditorContext }) {
  const dialog = projectDialog.value;
  const close = () => {
    projectDialog.value = null;
    devicesScene.value = null;
    focusAfterModal(() => document.querySelector<HTMLElement>(PROJECT_ENTRY));
  };
  if (dialog === 'new') return <NewProjectDialog onClose={close} onCreated={(id) => void ctx.store.flush().then((ok) => (ok ? location.assign(editorUrl(id)) : (close(), (message.value = { lines: [t.proj.notSaved], failed: true }))))} />;
  if (dialog === 'trash') return <TrashDialog ctx={ctx} onClose={close} />;
  if (dialog === 'devices') return <DevicesDialog ctx={ctx} onClose={close} {...(devicesScene.value ? { sceneId: devicesScene.value } : {})} />;
  if (dialog === 'settings')
    return (
      <Modal label={t.settings.heading} onClose={close} wide>
        <SettingsView projectId={ctx.session.stored ? ctx.store.project.value.id : null} onClose={close} />
      </Modal>
    );
  return null;
}

/** Why an item cannot run in this browser: it stays in the menu, marked, with the reason as its tooltip. */
const unavailable = (item: (typeof PROJECT_ITEMS)[number]): string | undefined => (item.chrome && !canDrawElements() ? t.ex.video.chromeOnly : undefined);

function ItemLabel({ id, ctx }: { id: ProjectItemId; ctx: EditorContext }) {
  const item = PROJECT_ITEMS.find((x) => x.id === id)!;
  const count = ctx.store.project.value.trash.length;
  return (
    <>
      <span>{t.proj.items[id]}</span>
      {item.shortcut && <kbd class="sim-kbd">{comboLabel(comboFor(item.shortcut)).join('+')}</kbd>}
      {id === 'trash' && <small>{count > 0 ? String(count) : ''}</small>}
    </>
  );
}

/** The menu on the top bar (PC and tablet). */
export function ProjectMenu({ ctx }: { ctx: EditorContext }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const actions = useProjectActions(ctx);
  const back = () => button.current?.focus();
  return (
    <>
      <button ref={button} type="button" class="sim-button" data-project-entry aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t.sc.project}
      </button>
      {open && (
        <ProjectPopover
          onClose={() => {
            setOpen(false);
            back();
          }}
        >
          {PROJECT_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              class={`sim-menu-item sim-project-item${item.id === 'trash' ? ' sim-more-trash' : ''}`}
              disabled={item.stored === true && !ctx.session.stored}
              aria-disabled={unavailable(item) ? 'true' : undefined}
              title={unavailable(item)}
              onClick={() => {
                if (unavailable(item)) return;
                setOpen(false);
                void actions.run(item.id);
              }}
            >
              <ItemLabel id={item.id} ctx={ctx} />
            </button>
          ))}
        </ProjectPopover>
      )}
    </>
  );
}

function ProjectPopover({ onClose, children }: { onClose: () => void; children: preact.ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  return (
    <div ref={ref} role="dialog" aria-label={t.sc.project} class="sim-popover sim-project-menu">
      {children}
    </div>
  );
}

/** The same items under Más, on a phone. */
export function ProjectMoreItems({ ctx, onPicked }: { ctx: EditorContext; onPicked: () => void }) {
  const actions = useProjectActions(ctx);
  return (
    <>
      <p class="sim-menu-heading">{t.sc.project}</p>
      {PROJECT_ITEMS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          class={`sim-menu-item${item.id === 'trash' ? ' sim-more-trash' : ''}`}
          disabled={item.stored === true && !ctx.session.stored}
          aria-disabled={unavailable(item) ? 'true' : undefined}
          title={unavailable(item)}
          onClick={() => {
            if (unavailable(item)) return;
            onPicked();
            void actions.run(item.id);
          }}
        >
          <ItemLabel id={item.id} ctx={ctx} />
        </button>
      ))}
    </>
  );
}

/** Ctrl+S saves now (the project saves itself; this only does not wait) and Ctrl+O opens a file. */
export function useProjectKeys(ctx: EditorContext): void {
  const actions = useProjectActions(ctx);
  const run = useRef(actions.run);
  run.current = actions.run;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (matches(e, 'save')) {
        e.preventDefault();
        void ctx.store.flush();
      } else if (matches(e, 'open') && ctx.session.stored) {
        e.preventDefault();
        void run.current('open');
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
}

/**
 * The example's demo (2026-12-28): what it is while it plays, and at its end
 * to watch it again; Ensayar leaves it at 00:00 of the take, to try by hand.
 */
function DemoNotice({ ctx }: { ctx: EditorContext }) {
  const { rehearsal } = ctx;
  const demo = ctx.session.demo.value;
  if (!demo) return null;
  const clock = rehearsal.clock.value;
  // Played to where the attempt stopped: its last order paused the clock there.
  const ended = rehearsal.replaying.value !== null && !clock.running && clock.baseUs > 0;
  return (
    <div role="status" class="sim-notice sim-startup-notice sim-demo-notice" data-demo={ended ? 'ended' : 'playing'}>
      <span>{ended ? t.demo.ended : t.demo.playing}</span>
      <span class="sim-demo-actions">
        {ended && (
          <button type="button" class="sim-button" onClick={() => void playDemo(rehearsal, ctx.session.demo)}>
            {t.demo.again}
          </button>
        )}
        <button type="button" class="sim-button sim-primary" onClick={() => rehearsal.restart()}>
          {t.demo.rehearse}
        </button>
      </span>
    </div>
  );
}

/** What the editor says about the project: read-only, migrated, media that do not load, the last export or import. */
export function ProjectNotices({ ctx }: { ctx: EditorContext }) {
  const startup = ctx.startup.value;
  const missing = ctx.session.missing.value;
  const media = ctx.store.project.value.media;
  const copying = ctx.session.copying.value;
  // While the example's media are copied, how far it has got takes the place of what is missing.
  const names = copying ? [] : missing.map((id) => media.find((m) => m.id === id)?.name).filter((n): n is string => n !== undefined);
  const [busy, setBusy] = useState(false);
  const removeMissing = () => {
    const gesture = `missing-${Date.now()}`;
    for (const id of missing) ctx.store.apply(moveToTrash(ctx.store.project.peek(), { kind: 'media', mediaId: id }, ctx.store.ids.next(), new Date().toISOString()), gesture);
    ctx.session.missing.value = [];
  };
  const m = message.value;
  return (
    <>
      {startup?.code === 'readOnly' && (
        <div role="alert" class="sim-notice sim-startup-notice sim-readonly-notice">
          <span>{t.proj.readOnly}</span>
          <button type="button" class="sim-button" onClick={() => ctx.session.takeOver()}>
            {t.proj.editHere}
          </button>
        </div>
      )}
      {startup?.code === 'migrated' && (
        <div role="status" class="sim-notice sim-startup-notice">
          <span>{t.proj.migratedBanner(startup.from)}</span>
          <button type="button" class="sim-link" aria-label={t.dismiss} onClick={() => (ctx.startup.value = null)}>
            ×
          </button>
        </div>
      )}
      <DemoNotice ctx={ctx} />
      {copying && (
        <div role="status" class="sim-notice sim-startup-notice" data-copying>
          {copying.done < 0 ? (
            <span>{t.proj.copiedExample}</span>
          ) : (
            <>
              <span>{t.proj.copyingExample(copying.done, copying.of)}</span>
              <progress max={copying.of} value={copying.done} aria-label={t.proj.copyingExample(copying.done, copying.of)} />
            </>
          )}
        </div>
      )}
      {names.length > 0 && (
        <div role="alert" class="sim-notice sim-startup-notice sim-missing-notice">
          <span>{t.proj.missingMedia(names)}</span>
          <button
            type="button"
            class="sim-button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void ctx.session.retryMissing().finally(() => setBusy(false));
            }}
          >
            {t.proj.retry}
          </button>
          <button type="button" class="sim-button" disabled={ctx.store.readOnly.value} title={t.proj.removeMissingHint} onClick={removeMissing}>
            {t.proj.removeMissing}
          </button>
        </div>
      )}
      {m && (
        <div role={m.failed ? 'alert' : 'status'} class="sim-notice sim-startup-notice">
          <span>
            {m.lines.map((line, i) => (
              <span key={i} class="sim-notice-line">
                {line}
              </span>
            ))}
          </span>
          <button type="button" class="sim-link" aria-label={t.dismiss} onClick={() => (message.value = null)}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
