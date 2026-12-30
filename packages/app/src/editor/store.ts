// SPDX-License-Identifier: GPL-3.0-or-later
// The project being edited: every change goes through the core's edits, so
// each one is a step of the session's history (board AL), and the project is
// saved in this browser a moment after it changes. The history lasts for the
// session; the project stays.
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import {
  cutForPurge,
  partPath,
  emptyHistory,
  purge as purgeTrash,
  jumpTo as jumpHistory,
  record,
  redo as redoHistory,
  rulesOf,
  type ActionPath,
  undo as undoHistory,
  type EditLabel,
  type EditResult,
  type History,
  type IdSource,
  type Notice,
  type Participant,
  type Patch,
  type Project,
  type Scene,
  type Storage,
} from '@simulacrum/core';

/** What the Inspector shows. Variables, messages and commands are of the scene being edited. */
export type Selection =
  | { kind: 'screen'; screenId: string }
  /** An element of a screen of the open flow (board G). */
  | { kind: 'element'; screenId: string; elementId: string }
  | { kind: 'device' }
  /** The scene being edited: name, language and region, time of the fiction (board AM). */
  | { kind: 'scene' }
  | { kind: 'media'; mediaId: string }
  | { kind: 'variable' | 'message' | 'command'; id: string }
  /** A rule of the device whose flow is open, found by its id wherever it lives; `actionPath`: the action picked on the map. */
  | { kind: 'rule'; ruleId: string; actionPath?: ActionPath }
  /**
   * A pack of the Sistema panel (board I), by its entry's key; the component
   * shown, the part edited and the state it is seen and edited in (board V).
   */
  | { kind: 'system'; id: string; component?: string; partId?: string; state?: 'rest' | 'hover' | 'pressed' | 'dismissed' }
  | null;
export type SaveState = 'saved' | 'pending' | 'failed';

/** Wait after the last change before saving and before the previews start again. */
export const SAVE_DELAY_MS = 500;
export const PREVIEW_DELAY_MS = 400;

/** Changes that only move screens on the map leave the previews alone. */
export function onlyMapPositions(patches: readonly Patch[]): boolean {
  return patches.length > 0 && patches.every((p) => p.path.includes('map'));
}

/** Ids for new things: random, so two editors never hand out the same one. */
export const randomIds: IdSource = {
  next: () => `id-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
};

export interface EditorStore {
  project: ReadonlySignal<Project>;
  history: ReadonlySignal<History>;
  sceneId: ReadonlySignal<string>;
  scene: ReadonlySignal<Scene>;
  /** The device whose flow the map and the inspector edit (top bar tabs). */
  deviceId: ReadonlySignal<string>;
  participant: ReadonlySignal<Participant | null>;
  selection: ReadonlySignal<Selection>;
  /** The screen the Pantalla panel shows: the last one selected, or its element's. */
  openScreen: ReadonlySignal<string | null>;
  /** Last edit refused, to show its notice. */
  notice: ReadonlySignal<Notice | null>;
  /** Grows with each change to what the devices show; the previews start again on it, a moment later. */
  previewVersion: ReadonlySignal<number>;
  saveState: ReadonlySignal<SaveState>;
  /**
   * Another tab is editing this project: this one shows it and plays its
   * previews, but edits nothing, saves nothing and records no attempt.
   */
  readOnly: ReadonlySignal<boolean>;
  setReadOnly(readOnly: boolean): void;
  ids: IdSource;
  /** Applies an edit's result. Edits of one gesture share `gesture` and are one step. Returns whether it was applied. */
  apply(result: EditResult, gesture?: string, label?: EditLabel): boolean;
  undo(): void;
  redo(): void;
  /** "Volver a este punto": `count` steps done. */
  jumpTo(count: number): void;
  setDevice(deviceId: string): void;
  /** Opens another scene of the project (board AT): its first device, nothing selected. */
  setScene(sceneId: string): void;
  /**
   * "Eliminar para siempre" and "Vaciar papelera" (board BC): not a step; the
   * history before it can no longer be undone. Returns the files to delete.
   */
  purge(entryIds: readonly string[] | 'all'): string[];
  select(selection: Selection): void;
  /** Shows a screen in the Pantalla panel without changing what is selected. */
  openScreenIn(screenId: string | null): void;
  dismissNotice(): void;
  /** Saves now what is waiting to be saved, or what the last time could not be; false when it could not. */
  flush(): Promise<boolean>;
}

export interface StoreOptions {
  project: Project;
  sceneId: string;
  deviceId?: string;
  storage: Pick<Storage, 'saveProject'>;
  ids?: IdSource;
  readOnly?: boolean;
}

export function createStore(options: StoreOptions): EditorStore {
  const project = signal(options.project);
  const history = signal<History>(emptyHistory());
  const sceneId = signal(options.sceneId);
  const scene = computed(() => project.value.scenes.find((s) => s.id === sceneId.value) ?? project.value.scenes[0]!);
  const deviceId = signal(options.deviceId ?? scene.value.participants[0]?.deviceId ?? '');
  const participant = computed(() => scene.value.participants.find((p) => p.deviceId === deviceId.value) ?? null);
  const selection = signal<Selection>(null);
  const opened = signal<string | null>(null);
  // The panel shows the screen asked for, while it exists; otherwise the start screen.
  const openScreen = computed(() => {
    const p = participant.value;
    if (!p) return null;
    const id = opened.value;
    return id !== null && p.screens.some((x) => x.id === id) ? id : p.screens.some((x) => x.id === p.startScreenId) ? p.startScreenId : (p.screens[0]?.id ?? null);
  });
  const notice = signal<Notice | null>(null);
  const flowVersion = signal(0);
  const previewVersion = signal(0);
  const saveState = signal<SaveState>('saved');
  const readOnly = signal(options.readOnly ?? false);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<void> = Promise.resolve();

  const save = (): Promise<void> => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    if (readOnly.peek()) return saving;
    const value = project.peek();
    saving = saving
      .then(() => options.storage.saveProject(value.id, value))
      .then(
        () => {
          if (project.peek() === value) saveState.value = 'saved';
        },
        () => {
          saveState.value = 'failed';
        },
      );
    return saving;
  };

  const changed = (patches: readonly Patch[]) => {
    saveState.value = 'pending';
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void save(), SAVE_DELAY_MS);
    if (onlyMapPositions(patches)) return;
    flowVersion.value++;
    if (previewTimer !== null) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => (previewVersion.value = flowVersion.peek()), PREVIEW_DELAY_MS);
  };

  /** What is selected may be gone after an edit, an undo or a jump. */
  const keepSelection = () => {
    const s = selection.peek();
    const p = participant.peek();
    const sc = scene.peek();
    const gone =
      (s?.kind === 'screen' && !p?.screens.some((x) => x.id === s.screenId)) ||
      (s?.kind === 'element' && !p?.screens.find((x) => x.id === s.screenId)?.elements.some((e) => e.id === s.elementId)) ||
      (s?.kind === 'media' && !project.peek().media.some((m) => m.id === s.mediaId)) ||
      (s?.kind === 'variable' && !s.id.startsWith('system:') && !sc.variables.some((x) => x.id === s.id)) ||
      (s?.kind === 'message' && !sc.messages.some((x) => x.id === s.id)) ||
      (s?.kind === 'command' && !sc.commands.some((x) => x.id === s.id)) ||
      (s?.kind === 'rule' && (!p || ![...rulesOf(p)].some((x) => x.rule.id === s.ruleId)));
    if (gone) selection.value = null;
    // A pack of the project's own that went, or the component or part of it that went (built-in ones stay).
    if (s?.kind === 'system' && !s.id.startsWith('builtin:')) {
      const ref = project.peek().systems.find((x) => x.id === s.id);
      const pack = ref?.pack;
      const component = s.component ? pack?.components.find((c) => c.id === s.component) : undefined;
      if (!ref) selection.value = null;
      else if (!pack) {
        // A built-in pack the project uses: its components do not change.
      } else if (s.component && !component) selection.value = { kind: 'system', id: s.id };
      else if (s.partId && component && !partPath(component.root, s.partId)) {
        const { partId: _, ...rest } = s;
        selection.value = rest;
      }
    }
    // The scene open may have gone to the trash: the store shows the first one.
    if (!project.peek().scenes.some((x) => x.id === sceneId.peek())) sceneId.value = scene.peek().id;
    if (!p && scene.peek().participants[0]) deviceId.value = scene.peek().participants[0]!.deviceId;
  };

  const openScene = (id: string) => {
    if (id === sceneId.peek() || !project.peek().scenes.some((x) => x.id === id)) return;
    sceneId.value = id;
    const first = scene.peek().participants;
    if (!first.some((x) => x.deviceId === deviceId.peek())) deviceId.value = first[0]?.deviceId ?? '';
    const s = selection.peek();
    if (s?.kind !== 'media') selection.value = null;
    opened.value = null;
    previewVersion.value = ++flowVersion.value;
  };

  /** Undo or redo of a step made in another scene opens that scene first, so the change is seen. */
  const followScene = (patches: readonly Patch[]) => {
    for (const patch of patches) {
      const [head, index] = patch.path;
      if (head !== 'scenes' || typeof index !== 'number' || patch.path.length < 3) continue;
      const id = project.peek().scenes[index]?.id;
      if (id !== undefined) openScene(id);
      return;
    }
  };

  const store: EditorStore = {
    project,
    history,
    sceneId,
    scene,
    deviceId,
    participant,
    selection,
    openScreen,
    notice,
    previewVersion,
    saveState,
    readOnly,
    setReadOnly(value) {
      readOnly.value = value;
    },
    ids: options.ids ?? randomIds,
    apply(result, gesture, label) {
      if (readOnly.peek()) return false;
      if (result.status === 'refused') {
        notice.value = result.notice;
        return false;
      }
      const change = label ? { ...result.change, label } : result.change;
      if (change.patches.length === 0) return true;
      batch(() => {
        project.value = change.project;
        history.value = record(history.peek(), change, gesture);
        notice.value = null;
        keepSelection();
      });
      changed(change.patches);
      return true;
    },
    undo() {
      if (readOnly.peek()) return;
      const step = history.peek().done.at(-1);
      const r = undoHistory(history.peek(), project.peek());
      if (!r || !step) return;
      batch(() => {
        project.value = r.project;
        history.value = r.history;
        followScene(step.inverse);
        keepSelection();
      });
      changed(step.inverse);
    },
    redo() {
      if (readOnly.peek()) return;
      const step = history.peek().undone.at(-1);
      const r = redoHistory(history.peek(), project.peek());
      if (!r || !step) return;
      batch(() => {
        project.value = r.project;
        history.value = r.history;
        followScene(step.patches);
        keepSelection();
      });
      changed(step.patches);
    },
    jumpTo(count) {
      if (readOnly.peek()) return;
      const h = history.peek();
      const steps = count < h.done.length ? h.done.slice(count) : h.undone.slice(-(count - h.done.length));
      const r = jumpHistory(h, project.peek(), count);
      if (r.project === project.peek()) return;
      batch(() => {
        project.value = r.project;
        history.value = r.history;
        keepSelection();
      });
      changed(steps.flatMap((s) => s.patches));
    },
    setDevice(id) {
      if (id === deviceId.peek()) return;
      batch(() => {
        deviceId.value = id;
        // Screens are of one device's flow; media and the scene's data stay selected.
        const s = selection.peek();
        if (s?.kind === 'screen' || s?.kind === 'element' || s?.kind === 'device' || s?.kind === 'rule') selection.value = null;
        opened.value = null;
      });
    },
    setScene(id) {
      batch(() => openScene(id));
    },
    purge(entryIds) {
      if (readOnly.peek()) return [];
      const r = purgeTrash(project.peek(), entryIds);
      if (r.project.trash.length === project.peek().trash.length) return [];
      batch(() => {
        project.value = r.project;
        history.value = cutForPurge(history.peek());
        notice.value = null;
      });
      saveState.value = 'pending';
      void save();
      return r.files;
    },
    select(s) {
      batch(() => {
        selection.value = s;
        if (s?.kind === 'screen' || s?.kind === 'element') opened.value = s.screenId;
      });
    },
    openScreenIn(id) {
      opened.value = id;
    },
    dismissNotice() {
      notice.value = null;
    },
    flush() {
      const saved = saveTimer !== null || saveState.peek() === 'failed' ? save() : saving;
      // Read-only, another tab keeps the project: there is nothing of this one to lose.
      return saved.then(() => readOnly.peek() || saveState.peek() !== 'failed');
    },
  };
  return store;
}
