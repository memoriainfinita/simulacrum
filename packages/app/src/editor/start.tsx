// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's entry, loaded only with ?editor: the actor on set never parses
// the dock's code nor gets its styles.
import { render } from 'preact';
import { signal } from '@preact/signals';
import { loadProject, type Project, type SystemPack } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { browserStorage } from '../ports/storage.ts';
import { readPref } from '../ports/userPrefs.ts';
import { EditorApp, LAYOUTS_KEY, currentDock } from './EditorApp.tsx';
import { normalizeLayouts, type PanelId } from './layouts.ts';
import { previews, type EditorContext, type EditorSettings } from './panels.tsx';
import { createStore } from './store.ts';
import './editor.css';

/**
 * Until the Inicio screen exists (board O), the editor opens this browser's
 * copy of the example, made from it the first time and kept from then on.
 */
async function openProject(example: Project, storage: ReturnType<typeof browserStorage>): Promise<Project> {
  try {
    const stored = await storage.loadProject(example.id);
    if (stored !== null) {
      const loaded = loadProject(stored);
      if (loaded.status === 'ok') return loaded.value;
    }
  } catch {
    // No IndexedDB: the example, for this visit.
  }
  return example;
}

export async function startEditor(root: HTMLElement, options: { project: Project; sceneId: string; files: MediaFiles; packFor(project: Project, systemId: string): SystemPack | null }): Promise<void> {
  const storage = browserStorage('editor');
  const project = await openProject(options.project, storage);
  const store = createStore({ project, sceneId: options.sceneId, storage });
  // Leaving the page saves what is waiting.
  addEventListener('pagehide', () => void store.flush());
  let stored: unknown;
  try {
    stored = await readPref(LAYOUTS_KEY);
  } catch {
    // No IndexedDB (a private window in some browsers): the built-in layouts, for this visit.
  }
  const ctx: EditorContext = {
    store,
    files: options.files,
    packFor: (systemId) => options.packFor(store.project.peek(), systemId),
    layouts: signal(normalizeLayouts(stored)),
    visible: signal<ReadonlySet<PanelId>>(new Set()),
    settings: signal<EditorSettings>({ hiddenPreviews: 'paused', previewFps: 30 }),
  };
  document.documentElement.lang = navigator.language;
  if (import.meta.env.DEV) Object.assign(globalThis, { simEditor: { ctx, store, previews, dock: currentDock } });
  render(<EditorApp ctx={ctx} />, root);
}
