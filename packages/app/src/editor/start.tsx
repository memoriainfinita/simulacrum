// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's entry, loaded only with ?editor: the actor on set never parses
// the dock's code nor gets its styles.
import { render } from 'preact';
import { computed, effect, signal } from '@preact/signals';
import { keepScreenOn } from '../export/keepAwake.ts';
import { loadProject, type Project, type SystemPack } from '@simulacrum/core';
import { copyMissing, opfsMediaStore, orphans, staleCache, type MediaStore } from '../ports/mediaFiles.ts';
import { browserClock } from '../ports/clock.ts';
import { browserStorage } from '../ports/storage.ts';
import { backupFiles, createExampleCopy, getMeta, keepBackup, listProjects, markOpened, readProjectJson } from '../ports/projects.ts';
import { lockProject } from '../ports/projectLock.ts';
import { readPref } from '../ports/userPrefs.ts';
import { applySettings, loadSettings, settings } from '../settings.ts';
import { t } from '../i18n.ts';
import { EditorApp, LAYOUTS_KEY, currentDock } from './EditorApp.tsx';
import { normalizeLayouts, setActive, type PanelId } from './layouts.ts';
import { previews, type EditorContext, type StartupNotice } from './panels.tsx';
import { Rehearsal } from './rehearsal.ts';
import { demoAttempt, playDemo, watchDemo } from './demo.ts';
import { createStore } from './store.ts';
import { CannotOpen } from './CannotOpen.tsx';
import { centralNet, rosterSource } from '../net/central.ts';
import { Deliveries } from '../net/delivery.ts';
import { LiveStage } from '../net/liveStage.ts';
import { OperatorFeed } from '../net/operatorFeed.ts';
import { centralOperator } from './OperatorPanel.tsx';
import type { Handoff } from '../net/handoff.ts';
import { instanceId } from '../net/identity.ts';
import './editor.css';
import '../home/home.css';

export interface EditorStart {
  example: Project;
  /** ?project=: the project to open; without it, the last one opened. */
  projectId: string | null;
  sceneId: string | null;
  exampleBase: string;
  packFor(project: Project, systemId: string, type?: Project['devices'][number]['type']): SystemPack | null;
  /** An operator that took control (board AV): this page becomes the central. */
  handoff?: Handoff;
}

/**
 * Which project ?editor opens: the one asked for; otherwise the last one
 * opened that is still there; otherwise a new copy of the example. Null when
 * this browser keeps nothing (no IndexedDB): the example, for this visit.
 */
async function pick(options: EditorStart): Promise<string | null> {
  try {
    if (options.projectId !== null) return options.projectId;
    for (const meta of await listProjects()) if ((await readProjectJson(meta.id)) !== null) return meta.id;
    return await createExampleCopy(options.example, options.exampleBase);
  } catch {
    return null;
  }
}

/** The project's files in OPFS: what nothing uses, the backups included, goes. An example's missing ones are fetched after, with the editor drawn. */
async function prepareFiles(files: MediaStore, project: Project, sweep: boolean): Promise<void> {
  try {
    if (!sweep) return;
    const kept = await backupFiles(project.id);
    const stored = [...(await files.list('assets')), ...(await files.list('systems'))];
    for (const path of orphans(stored, project, Date.now(), undefined, kept)) await files.remove(path);
    for (const path of staleCache(await files.list('cache'), project, kept)) await files.remove(path);
  } catch {
    // No OPFS (private window): media show as missing; the editor still opens.
  }
}

/** Media whose file this browser does not have. */
async function missingMedia(files: MediaStore, project: Project): Promise<string[]> {
  const out: string[] = [];
  for (const m of project.media) if (!(await files.has(m.file).catch(() => false))) out.push(m.id);
  return out;
}

export async function startEditor(root: HTMLElement, options: EditorStart): Promise<void> {
  effect(() => applySettings(settings.value));
  void loadSettings();
  const id = await pick(options);
  let project: Project;
  let stored: unknown = null;
  let migratedFrom: number | undefined;
  if (id === null) {
    project = options.example;
  } else {
    stored = await readProjectJson(id).catch(() => null);
    if (stored === null) {
      render(<CannotOpen reason={{ code: 'notFound' }} />, root);
      return;
    }
    const loaded = loadProject(stored);
    if (loaded.status === 'newer') {
      render(<CannotOpen reason={{ code: 'newer', version: loaded.version }} />, root);
      return;
    }
    if (loaded.status === 'invalid') {
      render(<CannotOpen reason={{ code: 'invalid', projectId: id, detail: loaded.issues.map((i) => `${i.path}: ${i.message}`).join('\n') }} />, root);
      return;
    }
    project = loaded.value;
    migratedFrom = loaded.migratedFrom;
    // The address names the project, so a reload or a bookmark opens this one.
    const q = new URLSearchParams(options.handoff ? 'editor' : location.search);
    if (q.get('project') !== id || options.handoff) {
      q.set('project', id);
      history.replaceState(null, '', `?${q.toString().replace(/=(&|$)/g, '$1')}`);
    }
  }
  document.title = `${project.name} · simulacrum`;
  const storage = id === null ? { saveProject: async () => {} } : browserStorage('editor');
  const handoff = options.handoff;
  const wanted = handoff ? (handoff.point?.sceneId ?? handoff.activeSceneId) : options.sceneId;
  const sceneId = project.scenes.some((s) => s.id === wanted) ? wanted! : project.scenes[0]!.id;
  // Filled in once the store exists; the lock may call them from then on.
  const late = { flush: async () => {}, lost: () => {} };
  const events = { flush: () => late.flush(), lost: () => late.lost() };
  handoff?.bindLock(events);
  const lock = id === null ? { held: true, takeOver: async () => location.reload() } : (handoff?.lock ?? (await lockProject(id, events)));
  if (id !== null && lock.held) {
    await keepBackup(id, stored).catch(() => {});
    await markOpened(id).catch(() => {});
  }
  const files = opfsMediaStore(project.id);
  const meta = id === null ? undefined : await getMeta(id).catch(() => undefined);
  await prepareFiles(files, project, lock.held);
  const store = createStore({ project, sceneId, storage, readOnly: !lock.held });
  const startup = signal<StartupNotice | null>(null);
  late.flush = async () => void (await store.flush());
  late.lost = () => {
    store.setReadOnly(true);
    startup.value = { code: 'readOnly' };
  };
  if (!lock.held) startup.value = { code: 'readOnly' };
  else if (migratedFrom !== undefined) {
    startup.value = { code: 'migrated', from: migratedFrom };
    // Saved in the current format at once: the backup kept above has it as it was.
    await storage.saveProject(project.id, project).catch(() => {});
  }
  // Leaving the page saves what is waiting.
  addEventListener('pagehide', () => void store.flush());
  let layouts: unknown;
  try {
    layouts = await readPref(LAYOUTS_KEY);
  } catch {
    // No IndexedDB (a private window in some browsers): the built-in layouts, for this visit.
  }
  const editorSettings = computed(() => ({ hiddenPreviews: settings.value.hiddenPreviews, previewFps: settings.value.previewFps }));
  const rehearsal = new Rehearsal({ store, files, fps: computed(() => editorSettings.value.previewFps), clock: browserClock });
  addEventListener('pagehide', () => void rehearsal.flush());
  // What each device holds, and the active scene: with the rehearsal's clock running, nothing is sent and it does not change.
  const deliveries = new Deliveries(centralNet(), store.project, files, computed(() => rehearsal.clock.value.running));
  // Devices that join choose among the active scene's devices (board AX); before there is one, among the open scene's.
  centralNet().attach(
    computed(() => {
      const p = store.project.value;
      return rosterSource(p, p.scenes.find((s) => s.id === deliveries.activeSceneId.value) ?? store.scene.value);
    }),
  );
  addEventListener('pagehide', () => deliveries.dispose());
  // One clock: the real devices in the simulation follow the editor's.
  const live = new LiveStage(centralNet(), deliveries, rehearsal, store, files);
  addEventListener('pagehide', () => live.dispose());
  // The tests read the running previews by device.
  effect(() => {
    previews.clear();
    for (const [deviceId, host] of rehearsal.hosts.value) previews.set(deviceId, host);
  });
  const missing = signal<string[]>(await missingMedia(files, project));
  // "Ver la demo" on Home: the example's recorded attempt plays back by itself, in the operator's view (2026-12-28).
  const params = new URLSearchParams(location.search);
  const demo = signal(!handoff && meta?.example && params.has('demo') ? await demoAttempt(project, sceneId) : null);
  if (params.has('demo')) {
    params.delete('demo');
    history.replaceState(null, '', `?${params.toString().replace(/=(&|$)/g, '$1')}`);
  }
  const copying = signal<{ done: number; of: number } | null>(null);
  const ctx: EditorContext = {
    store,
    files,
    packFor: (systemId, type) => options.packFor(store.project.peek(), systemId, type),
    // Taking control mid-show, the one who operated keeps the operator's view; the demo opens in it too (not saved: the next visit opens as it did).
    layouts: signal(handoff || demo.peek() ? setActive(normalizeLayouts(layouts), 'operator') : normalizeLayouts(layouts)),
    visible: signal<ReadonlySet<PanelId>>(new Set()),
    settings: editorSettings,
    startup,
    rehearsal,
    deliveries,
    live,
    session: {
      stored: id !== null,
      takeOver: () => void lock.takeOver(),
      missing,
      copying,
      demo,
      async retryMissing() {
        if (meta?.example) await copyMissing(files, store.project.peek(), options.exampleBase).catch(() => []);
        missing.value = await missingMedia(files, store.project.peek());
        if (missing.value.length === 0) previewsAgain(rehearsal);
      },
    },
  };
  // The operators joined from other devices (boards E, R, AV).
  const feed = new OperatorFeed(centralNet(), deliveries, rehearsal, store.project, (tick) => centralOperator(ctx, tick));
  addEventListener('pagehide', () => feed.dispose());
  if (handoff) takeOver(handoff, rehearsal, deliveries, live);
  // The central's screen stays on while devices are linked to it (spec, 2026-11-08): a sleeping screen would
  // hide the panel and, on a phone or tablet, slow the page that keeps the links.
  let awake: (() => void) | null = null;
  effect(() => {
    const linked = centralNet().peers.value.length > 0;
    if (linked && !awake) awake = keepScreenOn();
    else if (!linked && awake) {
      awake();
      awake = null;
    }
  });
  document.documentElement.lang = t.locale;
  if (import.meta.env.DEV) Object.assign(globalThis, { simEditor: { ctx, store, previews, dock: currentDock, files, deliveries, live, net: centralNet() } });
  render(<EditorApp ctx={ctx} />, root);
  const shown = demo.peek();
  if (shown) {
    rehearsal.activeTakes.value = { ...rehearsal.activeTakes.peek(), [sceneId]: shown.takeId };
    watchDemo(rehearsal, demo);
    void playDemo(rehearsal, demo);
  }
  // The example's media, the first time it is opened here: fetched with the editor in sight, which says how
  // far it has got; the previews take them when they are all in (2026-12-28).
  if (meta?.example && missing.peek().length > 0) {
    copying.value = { done: 0, of: missing.peek().length };
    void copyMissing(files, project, options.exampleBase, (done, of) => (copying.value = { done, of }))
      .catch(() => [])
      .then(async () => {
        missing.value = await missingMedia(files, store.project.peek()).catch(() => []);
        // Built again only while they wait at 00:00: an attempt under way keeps what was done on it (a jump
        // rebuilds from the clock alone), and the next Iniciar from 00:00 builds them with the media anyway.
        if (rehearsal.atStart.peek() && !rehearsal.clock.peek().running) {
          copying.value = null;
          previewsAgain(rehearsal);
          return;
        }
        copying.value = { done: -1, of: 0 };
        const stop = effect(() => {
          if (!rehearsal.atStart.value) return;
          copying.value = null;
          queueMicrotask(() => stop());
        });
      });
  }

}

/**
 * This page is the central now (board AV): the scene where the one that went
 * left it, its links adopted and told so in one go, so what a device sends
 * once it follows finds this central listening.
 */
function takeOver(h: Handoff, rehearsal: Rehearsal, deliveries: Deliveries, live: LiveStage): void {
  const net = centralNet();
  net.seed(h.assignments, h.order, h.formerCentral);
  deliveries.activeSceneId.value = h.activeSceneId;
  if (h.point) void rehearsal.adopt(h.point);
  for (const s of h.sessions) net.adopt(s);
  live.seed(h.inSimulation);
  for (const s of h.sessions) s.send({ type: 'takeover', instanceId: instanceId() });
}

/** Media that load now show in the previews: they start again from where they are. */
function previewsAgain(rehearsal: Rehearsal): void {
  rehearsal.refresh();
}
