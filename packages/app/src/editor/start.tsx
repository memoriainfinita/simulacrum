// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's entry, loaded only with ?editor: the actor on set never parses
// the dock's code nor gets its styles.
import { render } from 'preact';
import { signal } from '@preact/signals';
import type { Project, Scene, SystemPack } from '@simulacrum/core';
import type { MediaFiles } from '../ports/mediaFiles.ts';
import { readPref } from '../ports/userPrefs.ts';
import { EditorApp, LAYOUTS_KEY, currentDock } from './EditorApp.tsx';
import { normalizeLayouts, type PanelId } from './layouts.ts';
import { previews, type EditorContext, type EditorSettings } from './panels.tsx';
import './editor.css';

export async function startEditor(root: HTMLElement, options: { project: Project; scene: Scene; files: MediaFiles; packFor(systemId: string): SystemPack | null }): Promise<void> {
  let stored: unknown;
  try {
    stored = await readPref(LAYOUTS_KEY);
  } catch {
    // No IndexedDB (a private window in some browsers): the built-in layouts, for this visit.
  }
  const ctx: EditorContext = {
    ...options,
    layouts: signal(normalizeLayouts(stored)),
    visible: signal<ReadonlySet<PanelId>>(new Set()),
    settings: signal<EditorSettings>({ hiddenPreviews: 'paused', previewFps: 30 }),
  };
  document.documentElement.lang = navigator.language;
  if (import.meta.env.DEV) Object.assign(globalThis, { simEditor: { ctx, previews, dock: currentDock } });
  render(<EditorApp ctx={ctx} />, root);
}
