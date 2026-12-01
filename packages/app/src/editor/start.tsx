// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's entry, loaded only with ?editor: the actor on set never parses
// the dock's code nor gets its styles.
import { render } from 'preact';
import { computed, effect, signal } from '@preact/signals';
import { loadProject, type Project, type Storage, type SystemPack } from '@simulacrum/core';
import { copyMissing, opfsMediaStore, orphans, staleCache, type MediaStore } from '../ports/mediaFiles.ts';
import { browserClock } from '../ports/clock.ts';
import { browserStorage } from '../ports/storage.ts';
import { readPref } from '../ports/userPrefs.ts';
import { EditorApp, LAYOUTS_KEY, currentDock } from './EditorApp.tsx';
import { normalizeLayouts, type PanelId } from './layouts.ts';
import { previews, type EditorContext, type EditorSettings, type StartupNotice } from './panels.tsx';
import { Rehearsal } from './rehearsal.ts';
import { createStore } from './store.ts';
import './editor.css';

/**
 * Until the Inicio screen exists (board O), the editor opens this browser's
 * copy of the example, made from it the first time and kept from then on. A
 * copy that no longer loads is never saved over: it is kept aside under
 * another key, and the editor says so.
 */
async function openProject(example: Project, storage: Storage): Promise<{ project: Project; notice: StartupNotice | null }> {
  let stored: unknown;
  try {
    stored = await storage.loadProject(example.id);
  } catch {
    // No IndexedDB: the example, for this visit.
    return { project: example, notice: null };
  }
  if (stored === null) return { project: example, notice: null };
  const loaded = loadProject(stored);
  if (loaded.status === 'ok') return { project: loaded.value, notice: null };
  const key = `${example.id}~unreadable~${new Date().toISOString()}`;
  try {
    await storage.saveProject(key, stored);
  } catch {
    // Could not keep it aside: do not touch it either. The editor opens the example without saving.
    return { project: example, notice: { code: 'unreadableNotKept' } };
  }
  return { project: example, notice: { code: 'unreadableKept', key } };
}

/** The project's files in OPFS: what the example serves and is missing gets copied; what nothing uses goes. */
async function prepareFiles(files: MediaStore, project: Project, exampleBase: string): Promise<void> {
  try {
    await copyMissing(files, project, exampleBase);
    const now = Date.now();
    for (const path of orphans(await files.list('assets'), project, now)) await files.remove(path);
    for (const path of staleCache(await files.list('cache'), project)) await files.remove(path);
  } catch {
    // No OPFS (private window): media show as missing; the editor still opens.
  }
}

export async function startEditor(root: HTMLElement, options: { project: Project; sceneId: string; exampleBase: string; packFor(project: Project, systemId: string): SystemPack | null }): Promise<void> {
  const storage = browserStorage('editor');
  const opened = await openProject(options.project, storage);
  const project = opened.project;
  const files = opfsMediaStore(project.id);
  await prepareFiles(files, project, options.exampleBase);
  // Without a place to keep it, the copy that did not load is not saved over.
  const keep = opened.notice?.code === 'unreadableNotKept' ? { saveProject: async () => {} } : storage;
  const store = createStore({ project, sceneId: options.sceneId, storage: keep });
  // Leaving the page saves what is waiting.
  addEventListener('pagehide', () => void store.flush());
  let stored: unknown;
  try {
    stored = await readPref(LAYOUTS_KEY);
  } catch {
    // No IndexedDB (a private window in some browsers): the built-in layouts, for this visit.
  }
  const settings = signal<EditorSettings>({ hiddenPreviews: 'paused', previewFps: 30 });
  const rehearsal = new Rehearsal({ store, files, fps: computed(() => settings.value.previewFps), clock: browserClock });
  addEventListener('pagehide', () => void rehearsal.flush());
  // The tests read the running previews by device.
  effect(() => {
    previews.clear();
    for (const [id, host] of rehearsal.hosts.value) previews.set(id, host);
  });
  const ctx: EditorContext = {
    store,
    files,
    packFor: (systemId) => options.packFor(store.project.peek(), systemId),
    layouts: signal(normalizeLayouts(stored)),
    visible: signal<ReadonlySet<PanelId>>(new Set()),
    settings,
    startup: signal(opened.notice),
    rehearsal,
  };
  document.documentElement.lang = navigator.language;
  if (import.meta.env.DEV) Object.assign(globalThis, { simEditor: { ctx, store, previews, dock: currentDock, files } });
  render(<EditorApp ctx={ctx} />, root);
}
