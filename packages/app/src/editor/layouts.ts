// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's layouts, without the DOM: the panels there are, the built-in
// layouts, the ones the user saves, and what is read back from storage. A
// layout belongs to the user, not to the scene. The dock itself is kept in
// dockview's own serialized form; this module only builds, checks and cleans it.

export const PANELS = ['stage', 'map', 'screen', 'inspector', 'timeline', 'system', 'operator', 'takes', 'media', 'variables', 'tracking'] as const;
export type PanelId = (typeof PANELS)[number];
export const isPanel = (v: unknown): v is PanelId => typeof v === 'string' && (PANELS as readonly string[]).includes(v);

export const BUILT_IN = ['scene', 'edit', 'operator'] as const;
export type BuiltInId = (typeof BUILT_IN)[number];
export const isBuiltIn = (id: string): id is BuiltInId => (BUILT_IN as readonly string[]).includes(id);

export const LAYOUTS_VERSION = 1;
export const NAME_MAX = 40;
export const CUSTOM_MAX = 20;

/** The shape dockview writes with `toJSON` and reads with `fromJSON`, as far as this module needs it. */
export interface DockLeaf {
  type: 'leaf';
  data: { views: string[]; activeView?: string; id: string };
  size?: number;
}
export interface DockBranch {
  type: 'branch';
  data: DockNode[];
  size?: number;
}
export type DockNode = DockLeaf | DockBranch;
export interface DockPanelState {
  id: string;
  contentComponent: string;
  tabComponent: string;
  title: string;
  renderer: 'always';
}
export interface DockJson {
  grid: { root: DockNode; width: number; height: number; orientation: 'HORIZONTAL' | 'VERTICAL' };
  panels: Record<string, DockPanelState>;
  activeGroup?: string;
}

export interface SavedLayout {
  id: string;
  /** Empty for the built-in ones: the interface names them in its language. */
  name: string;
  /** null: as it comes (a built-in one not changed yet). */
  dock: DockJson | null;
}

export interface Layouts {
  version: typeof LAYOUTS_VERSION;
  /** The built-in layouts, as changed, then the saved ones. */
  list: SavedLayout[];
  active: string;
  /** Devices whose preview is switched off in the Stage panel. */
  hiddenPreviews: string[];
}

// A built-in layout as a tree: a split alternates direction at each level, starting with a row.
type Tree = { tabs: PanelId[]; size: number } | { split: Tree[]; size: number };
const tabs = (size: number, ...ids: PanelId[]): Tree => ({ tabs: ids, size });
const split = (size: number, ...children: Tree[]): Tree => ({ split: children, size });

const FACTORY: Record<BuiltInId, Tree> = {
  // Scene first (layout C): the devices live on top, the shared timeline under them,
  // map and screen at the side with the inspector.
  scene: split(1, split(0.72, tabs(0.62, 'stage'), tabs(0.38, 'timeline')), split(0.28, tabs(0.55, 'map', 'screen', 'system'), tabs(0.45, 'inspector'))),
  // Building the flow: the map gets the room, the devices in a corner.
  edit: split(1, split(0.74, tabs(0.7, 'map', 'screen', 'system'), tabs(0.3, 'timeline', 'media', 'variables')), split(0.26, tabs(0.6, 'inspector'), tabs(0.4, 'stage'))),
  // Shooting: the devices and the clock, the operator's controls and the takes.
  operator: split(1, split(0.7, tabs(0.65, 'stage'), tabs(0.35, 'timeline')), split(0.3, tabs(0.6, 'operator', 'tracking'), tabs(0.4, 'takes'))),
};

const W = 1200;
const H = 800;

/** A panel's entry in the dock. Its title is replaced by the name in the interface's language. */
export function panelState(id: PanelId): DockPanelState {
  return { id, contentComponent: id, tabComponent: 'tab', title: id, renderer: 'always' };
}

export function factoryDock(id: BuiltInId): DockJson {
  const panels: DockJson['panels'] = {};
  let groups = 0;
  let first: string | undefined;
  const build = (t: Tree, length: number, horizontal: boolean): DockNode => {
    const size = Math.round(t.size * length);
    if ('tabs' in t) {
      const gid = `g${++groups}`;
      first ??= gid;
      for (const p of t.tabs) panels[p] = panelState(p);
      return { type: 'leaf', data: { views: [...t.tabs], activeView: t.tabs[0]!, id: gid }, size };
    }
    // The children of a row share its width; theirs, the height.
    return { type: 'branch', data: t.split.map((c) => build(c, horizontal ? W : H, !horizontal)), size };
  };
  const root = build(FACTORY[id], H, true);
  return { grid: { root, width: W, height: H, orientation: 'HORIZONTAL' }, panels, ...(first ? { activeGroup: first } : {}) };
}

export function builtIn(id: BuiltInId): SavedLayout {
  return { id, name: '', dock: null };
}

export function defaultLayouts(): Layouts {
  return { version: LAYOUTS_VERSION, list: BUILT_IN.map(builtIn), active: 'scene', hiddenPreviews: [] };
}

/** The dock of a layout, the factory one when it was not changed. */
export function dockOf(layout: SavedLayout): DockJson {
  return layout.dock ?? factoryDock(isBuiltIn(layout.id) ? layout.id : 'scene');
}

export function activeLayout(l: Layouts): SavedLayout {
  return l.list.find((x) => x.id === l.active) ?? l.list[0]!;
}

/** Panels a dock shows, in the order they appear. */
export function panelsIn(dock: DockJson): PanelId[] {
  const out: PanelId[] = [];
  const walk = (n: DockNode): void => {
    if (n.type === 'leaf') {
      for (const v of n.data.views) if (isPanel(v)) out.push(v);
    } else {
      for (const c of n.data) walk(c);
    }
  };
  walk(dock.grid.root);
  return out;
}

/** Where a splitter sits in a dock: the split it divides and the child before it. */
export interface SplitRef {
  path: number[];
  index: number;
}

/**
 * The splitter at a point of the dock (in its own pixels, from its top left
 * corner), worked out from the sizes the dock keeps. null when no splitter is
 * within `tolerance` of the point.
 */
export function splitAt(dock: DockJson, x: number, y: number, tolerance = 6): SplitRef | null {
  const walk = (n: DockNode, path: number[], left: number, top: number, w: number, h: number, horizontal: boolean): SplitRef | null => {
    if (n.type === 'leaf') return null;
    let at = horizontal ? left : top;
    for (let i = 0; i < n.data.length; i++) {
      const c = n.data[i]!;
      const size = c.size ?? 0;
      const end = at + size;
      const across = horizontal ? y >= top && y <= top + h : x >= left && x <= left + w;
      if (i < n.data.length - 1 && across && Math.abs((horizontal ? x : y) - end) <= tolerance) return { path, index: i };
      const inside = horizontal ? x > at && x < end && across : y > at && y < end && across;
      if (inside) {
        const found = horizontal ? walk(c, [...path, i], at, top, size, h, false) : walk(c, [...path, i], left, at, w, size, true);
        if (found) return found;
      }
      at = end;
    }
    return null;
  };
  const g = dock.grid;
  return walk(g.root, [], 0, 0, g.width, g.height, g.orientation === 'HORIZONTAL');
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The splitter put back where the reference layout has it: the two sides keep
 * the room they share between them and split it as in the reference, found by
 * the panels on each side. Halves when the reference has no such split (the
 * panels were moved since, or there is no reference).
 */
export function resetSplit(dock: DockJson, at: SplitRef, reference: DockJson | null): DockJson {
  const copy = structuredClone(dock);
  let node: DockNode = copy.grid.root;
  for (const i of at.path) {
    if (node.type !== 'branch' || !node.data[i]) return dock;
    node = node.data[i]!;
  }
  if (node.type !== 'branch') return dock;
  const a = node.data[at.index];
  const b = node.data[at.index + 1];
  if (!a || !b || !a.size || !b.size) return dock;
  const panelsOf = (n: DockNode) => panelsIn({ ...copy, grid: { ...copy.grid, root: n } });
  const pa = panelsOf(a);
  const pb = panelsOf(b);
  let share = 0.5;
  const find = (n: DockNode): boolean => {
    if (n.type === 'leaf') return false;
    for (let i = 0; i + 1 < n.data.length; i++) {
      const ra = n.data[i]!;
      const rb = n.data[i + 1]!;
      if (ra.size && rb.size && sameSet(panelsOf(ra), pa) && sameSet(panelsOf(rb), pb)) {
        share = ra.size / (ra.size + rb.size);
        return true;
      }
    }
    return n.data.some(find);
  };
  if (reference) find(reference.grid.root);
  const total = a.size + b.size;
  const sizeA = Math.round(total * share);
  scaleAlong(a, sizeA / a.size);
  scaleAlong(b, (total - sizeA) / b.size);
  return copy;
}

/** A node resized along its parent's direction, and the nodes inside it that run the same way with it. */
function scaleAlong(n: DockNode, f: number): void {
  if (n.size) n.size = Math.round(n.size * f);
  if (n.type !== 'branch') return;
  for (const c of n.data) if (c.type === 'branch') for (const g of c.data) scaleAlong(g, f);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A dock read back from storage, cleaned: only known panels, each once, empty
 * groups and splits removed. null when nothing usable is left. Floating and
 * popout groups are dropped: the editor offers neither.
 */
export function sanitizeDock(raw: unknown): DockJson | null {
  if (!isObject(raw) || !isObject(raw.grid) || !isObject(raw.panels)) return null;
  const grid = raw.grid;
  const stored = raw.panels;
  const orientation = grid.orientation === 'VERTICAL' || grid.orientation === 'HORIZONTAL' ? grid.orientation : null;
  if (!orientation) return null;
  const seen = new Set<PanelId>();
  const groupIds = new Set<string>();
  const clean = (n: unknown): DockNode | null => {
    if (!isObject(n)) return null;
    const size = typeof n.size === 'number' && Number.isFinite(n.size) && n.size > 0 ? { size: n.size } : {};
    if (n.type === 'leaf' && isObject(n.data)) {
      const d = n.data;
      if (typeof d.id !== 'string' || groupIds.has(d.id) || !Array.isArray(d.views)) return null;
      const views = d.views.filter((v): v is PanelId => isPanel(v) && !seen.has(v) && isObject(stored[v]));
      if (views.length === 0) return null;
      for (const v of views) seen.add(v);
      groupIds.add(d.id);
      const activeView = typeof d.activeView === 'string' && (views as string[]).includes(d.activeView) ? d.activeView : views[0]!;
      return { type: 'leaf', data: { views, activeView, id: d.id }, ...size };
    }
    if (n.type === 'branch' && Array.isArray(n.data)) {
      const children = n.data.map(clean).filter((c): c is DockNode => c !== null);
      if (children.length === 0) return null;
      return { type: 'branch', data: children, ...size };
    }
    return null;
  };
  let root = clean(grid.root);
  if (!root) return null;
  // dockview's root is always a branch.
  if (root.type === 'leaf') root = { type: 'branch', data: [root] };
  const panels: DockJson['panels'] = {};
  for (const id of seen) panels[id] = panelState(id);
  const width = typeof grid.width === 'number' && grid.width > 0 ? grid.width : W;
  const height = typeof grid.height === 'number' && grid.height > 0 ? grid.height : H;
  const activeGroup = typeof raw.activeGroup === 'string' && groupIds.has(raw.activeGroup) ? { activeGroup: raw.activeGroup } : {};
  return { grid: { root, width, height, orientation }, panels, ...activeGroup };
}

// Each stored version's step to the next one. None yet: version 1 is the first.
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {};

/** What storage gave back, as layouts to use: unknown or broken parts fall back to the built-in ones. */
export function normalizeLayouts(raw: unknown): Layouts {
  const base = defaultLayouts();
  if (!isObject(raw) || typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version > LAYOUTS_VERSION || raw.version < 1) return base;
  let data = raw;
  for (let v = raw.version; v < LAYOUTS_VERSION; v++) data = MIGRATIONS[v]!(data);
  const list: SavedLayout[] = BUILT_IN.map(builtIn);
  const stored = Array.isArray(data.list) ? data.list : [];
  for (const item of stored) {
    if (!isObject(item) || typeof item.id !== 'string') continue;
    const dock = item.dock === null ? null : sanitizeDock(item.dock);
    if (isBuiltIn(item.id)) {
      list[BUILT_IN.indexOf(item.id)] = { id: item.id, name: '', dock };
    } else if (dock && typeof item.name === 'string' && item.name.trim() && !list.some((l) => l.id === item.id) && list.length < BUILT_IN.length + CUSTOM_MAX) {
      list.push({ id: item.id, name: item.name.trim().slice(0, NAME_MAX), dock });
    }
  }
  const active = typeof data.active === 'string' && list.some((l) => l.id === data.active) ? data.active : base.active;
  const hiddenPreviews = Array.isArray(data.hiddenPreviews) ? [...new Set(data.hiddenPreviews.filter((x): x is string => typeof x === 'string'))] : [];
  return { version: LAYOUTS_VERSION, list, active, hiddenPreviews };
}

/** The dock as it is now, kept in the active layout. */
export function replaceActiveDock(l: Layouts, dock: DockJson): Layouts {
  return { ...l, list: l.list.map((x) => (x.id === l.active ? { ...x, dock } : x)) };
}

export function setActive(l: Layouts, id: string): Layouts {
  return l.list.some((x) => x.id === id) ? { ...l, active: id } : l;
}

/** A new layout with the current dock, made the active one. null when the name is empty or there are too many. */
export function saveAs(l: Layouts, name: string, dock: DockJson, newId: string): Layouts | null {
  const n = name.trim().slice(0, NAME_MAX);
  if (!n || l.list.length >= BUILT_IN.length + CUSTOM_MAX || l.list.some((x) => x.id === newId)) return null;
  return { ...l, list: [...l.list, { id: newId, name: n, dock }], active: newId };
}

/** A built-in layout back as it came; a saved one is left as it is. */
export function resetLayout(l: Layouts, id: string): Layouts {
  return isBuiltIn(id) ? { ...l, list: l.list.map((x) => (x.id === id ? builtIn(id) : x)) } : l;
}

export function deleteLayout(l: Layouts, id: string): Layouts {
  if (isBuiltIn(id)) return l;
  return { ...l, list: l.list.filter((x) => x.id !== id), active: l.active === id ? 'scene' : l.active };
}

export function setPreviewShown(l: Layouts, deviceId: string, shown: boolean): Layouts {
  const hidden = l.hiddenPreviews.filter((d) => d !== deviceId);
  return { ...l, hiddenPreviews: shown ? hidden : [...hidden, deviceId] };
}
