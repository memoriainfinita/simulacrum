// SPDX-License-Identifier: GPL-3.0-or-later
// Edits as patches. A transaction applies small steps to a JSON tree without
// mutating it (it copies only the path it touches) and records, for each
// step, the patch and the patch that undoes it. Undo is then generic and
// exact: apply the inverse patches in reverse order.

export type PathSegment = string | number;
export type Path = readonly PathSegment[];

export type Patch =
  /** Sets an object key, adding it if missing. */
  | { op: 'set'; path: Path; value: unknown }
  /** Removes an object key. */
  | { op: 'unset'; path: Path }
  /** Inserts into the array at `path`. */
  | { op: 'insert'; path: Path; index: number; value: unknown }
  /** Removes from the array at `path`. */
  | { op: 'remove'; path: Path; index: number }
  /** Moves within the array at `path`. */
  | { op: 'move'; path: Path; from: number; to: number };

type Json = unknown;
type Obj = Record<string, Json>;

/** Deep copy of JSON data, so a value handed to a patch is never shared with the caller. */
export function cloneJson<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function getAt(root: Json, path: Path): Json {
  let node = root;
  for (const seg of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Obj)[seg as string];
  }
  return node;
}

/** Copies every node along the path and hands the last one to `edit`, which may change it in place. */
function updateAt(root: Json, path: Path, edit: (node: Json) => void): Json {
  const copy = (node: Json): Json => (Array.isArray(node) ? [...node] : { ...(node as Obj) });
  const top = copy(root);
  let node = top;
  for (const seg of path) {
    const child = (node as Obj)[seg as string];
    if (child === null || typeof child !== 'object') throw new Error(`no node at ${path.join('/')}`);
    const next = copy(child);
    (node as Obj)[seg as string] = next;
    node = next;
  }
  edit(node);
  return top;
}

function arrayAt(node: Json, path: Path): Json[] {
  if (!Array.isArray(node)) throw new Error(`not an array at ${path.join('/')}`);
  return node;
}

/** Applies one patch and returns the new root and the patch that undoes it. */
export function applyPatch(root: Json, patch: Patch): { root: Json; inverse: Patch } {
  switch (patch.op) {
    case 'set':
    case 'unset': {
      const parent = patch.path.slice(0, -1);
      const key = patch.path.at(-1);
      if (key === undefined) throw new Error('cannot replace the root');
      const container = getAt(root, parent);
      if (container === null || typeof container !== 'object') throw new Error(`no node at ${parent.join('/')}`);
      const had = Object.hasOwn(container as Obj, key as string);
      const before = (container as Obj)[key as string];
      const next = updateAt(root, parent, (node) => {
        if (patch.op === 'set') (node as Obj)[key as string] = patch.value;
        else delete (node as Obj)[key as string];
      });
      const inverse: Patch = had ? { op: 'set', path: patch.path, value: before } : { op: 'unset', path: patch.path };
      return { root: next, inverse };
    }
    case 'insert': {
      const list = arrayAt(getAt(root, patch.path), patch.path);
      if (patch.index < 0 || patch.index > list.length) throw new Error(`index ${patch.index} out of range at ${patch.path.join('/')}`);
      const next = updateAt(root, patch.path, (node) => (node as Json[]).splice(patch.index, 0, patch.value));
      return { root: next, inverse: { op: 'remove', path: patch.path, index: patch.index } };
    }
    case 'remove': {
      const list = arrayAt(getAt(root, patch.path), patch.path);
      if (patch.index < 0 || patch.index >= list.length) throw new Error(`index ${patch.index} out of range at ${patch.path.join('/')}`);
      const value = list[patch.index];
      const next = updateAt(root, patch.path, (node) => (node as Json[]).splice(patch.index, 1));
      return { root: next, inverse: { op: 'insert', path: patch.path, index: patch.index, value } };
    }
    case 'move': {
      const list = arrayAt(getAt(root, patch.path), patch.path);
      const ok = (i: number) => i >= 0 && i < list.length;
      if (!ok(patch.from) || !ok(patch.to)) throw new Error(`move out of range at ${patch.path.join('/')}`);
      const next = updateAt(root, patch.path, (node) => {
        const arr = node as Json[];
        const [item] = arr.splice(patch.from, 1);
        arr.splice(patch.to, 0, item);
      });
      return { root: next, inverse: { op: 'move', path: patch.path, from: patch.to, to: patch.from } };
    }
  }
}

/** Applies patches in order. */
export function applyPatches<T>(root: T, patches: readonly Patch[]): T {
  let node: Json = root;
  for (const p of patches) node = applyPatch(node, p).root;
  return node as T;
}

/**
 * Collects the steps of one edit. `inverse` is already in the order to apply
 * it (last step undone first).
 */
export class Tx<T> {
  private current: Json;
  readonly patches: Patch[] = [];
  private readonly undo: Patch[] = [];

  constructor(root: T) {
    this.current = root;
  }

  get value(): T {
    return this.current as T;
  }

  get inverse(): Patch[] {
    return [...this.undo].reverse();
  }

  get<V = unknown>(path: Path): V {
    return getAt(this.current, path) as V;
  }

  set(path: Path, value: unknown): this {
    return this.apply(value === undefined ? { op: 'unset', path } : { op: 'set', path, value: cloneJson(value) });
  }

  unset(path: Path): this {
    if (getAt(this.current, path) === undefined) return this;
    return this.apply({ op: 'unset', path });
  }

  insert(path: Path, index: number, value: unknown): this {
    return this.apply({ op: 'insert', path, index, value: cloneJson(value) });
  }

  push(path: Path, value: unknown): this {
    return this.insert(path, this.get<unknown[]>(path).length, value);
  }

  remove(path: Path, index: number): this {
    return this.apply({ op: 'remove', path, index });
  }

  move(path: Path, from: number, to: number): this {
    if (from === to) return this;
    return this.apply({ op: 'move', path, from, to });
  }

  private apply(patch: Patch): this {
    const r = applyPatch(this.current, patch);
    this.current = r.root;
    this.patches.push(patch);
    this.undo.push(r.inverse);
    return this;
  }
}
