// SPDX-License-Identifier: GPL-3.0-or-later
// Undo history of the editing session (board AL): linear, kept only for the
// session, never saved. Edits of one gesture (a drag, typing in a field)
// carry the same key and become one step.
import type { Project } from '../model/schema.ts';
import type { Notice } from '../notice.ts';
import { applyPatches, type Patch } from './tx.ts';

/** What the history shows for a step; the interface turns it into words. */
export interface EditLabel {
  code: string;
  params: Record<string, string | number>;
}

/** Result of an edit: the new project and the patches to redo and undo it. */
export interface Change {
  project: Project;
  patches: Patch[];
  inverse: Patch[];
  label: EditLabel;
}

export type EditResult = { status: 'ok'; change: Change } | { status: 'refused'; notice: Notice };

export interface Step {
  label: EditLabel;
  patches: Patch[];
  inverse: Patch[];
  /** Same key as the step before: both are one gesture and merge. */
  gesture?: string;
}

export interface History {
  done: Step[];
  undone: Step[];
}

export const emptyHistory = (): History => ({ done: [], undone: [] });

/** Adds an edit. A new edit drops what could be redone. */
export function record(history: History, change: Change, gesture?: string): History {
  if (change.patches.length === 0) return history;
  const top = history.done.at(-1);
  if (gesture !== undefined && top?.gesture === gesture && history.undone.length === 0) {
    const merged: Step = {
      label: change.label,
      patches: [...top.patches, ...change.patches],
      inverse: [...change.inverse, ...top.inverse],
      gesture,
    };
    return { done: [...history.done.slice(0, -1), merged], undone: [] };
  }
  const step: Step = { label: change.label, patches: change.patches, inverse: change.inverse };
  if (gesture !== undefined) step.gesture = gesture;
  return { done: [...history.done, step], undone: [] };
}

export function undo(history: History, project: Project): { history: History; project: Project } | null {
  const step = history.done.at(-1);
  if (!step) return null;
  return {
    project: applyPatches(project, step.inverse),
    history: { done: history.done.slice(0, -1), undone: [...history.undone, step] },
  };
}

export function redo(history: History, project: Project): { history: History; project: Project } | null {
  const step = history.undone.at(-1);
  if (!step) return null;
  return {
    project: applyPatches(project, step.patches),
    history: { done: [...history.done, step], undone: history.undone.slice(0, -1) },
  };
}

/**
 * "Volver a este punto": leaves `count` steps done, undoing or redoing what
 * is needed. Steps undone this way can still be redone.
 */
export function jumpTo(history: History, project: Project, count: number): { history: History; project: Project } {
  let h = history;
  let p = project;
  while (h.done.length > count) ({ history: h, project: p } = undo(h, p)!);
  while (h.done.length < count && h.undone.length > 0) ({ history: h, project: p } = redo(h, p)!);
  return { history: h, project: p };
}

const touchesTrash = (step: Step) => [...step.patches, ...step.inverse].some((p) => p.path[0] === 'trash');

/**
 * After deleting for good from the trash: the history cannot bring it back,
 * so it is cut after the last step that touched the trash, done or undone.
 * The steps kept do not touch the trash, so their patches still apply.
 */
export function cutForPurge(history: History): History {
  const last = history.done.findLastIndex(touchesTrash);
  return {
    done: last < 0 ? history.done : history.done.slice(last + 1),
    undone: history.undone.some(touchesTrash) ? [] : history.undone,
  };
}
