// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN,
  type DockBranch,
  CUSTOM_MAX,
  LAYOUTS_VERSION,
  PANELS,
  activeLayout,
  defaultLayouts,
  deleteLayout,
  dockOf,
  factoryDock,
  resetSplit,
  splitAt,
  normalizeLayouts,
  panelsIn,
  replaceActiveDock,
  resetLayout,
  sanitizeDock,
  saveAs,
  setPreviewShown,
  type DockJson,
} from '../src/editor/layouts.ts';

describe('editor layouts', () => {
  it('builds the built-in layouts with every panel once and alternating splits', () => {
    for (const id of BUILT_IN) {
      const dock = factoryDock(id);
      const shown = panelsIn(dock);
      expect(new Set(shown).size).toBe(shown.length);
      expect(Object.keys(dock.panels).sort()).toEqual([...shown].sort());
      expect(dock.grid.root.type).toBe('branch');
      expect(sanitizeDock(dock)).toEqual(dock);
    }
    expect(panelsIn(factoryDock('scene'))).toContain('stage');
    expect(panelsIn(factoryDock('operator'))).toContain('operator');
    // Every panel is in at least one built-in layout.
    const all = new Set(BUILT_IN.flatMap((id) => panelsIn(factoryDock(id))));
    expect([...all].sort()).toEqual([...PANELS].sort());
  });

  it('cleans a stored dock: unknown and repeated panels, empty groups, floating groups', () => {
    const raw = {
      grid: {
        orientation: 'HORIZONTAL',
        width: 1000,
        height: 600,
        root: {
          type: 'branch',
          data: [
            { type: 'leaf', data: { id: 'a', views: ['map', 'preview:gone', 'old-panel'], activeView: 'old-panel' }, size: 500 },
            { type: 'leaf', data: { id: 'b', views: ['map'] }, size: 300 },
            { type: 'branch', data: [{ type: 'leaf', data: { id: 'c', views: [] } }], size: 200 },
            { type: 'leaf', data: { id: 'd', views: ['inspector'] }, size: -4 },
          ],
          size: 600,
        },
      },
      panels: { map: { id: 'map' }, 'old-panel': { id: 'old-panel' }, inspector: { id: 'inspector', renderer: 'onlyWhenVisible' } },
      floatingGroups: [{ data: { id: 'f', views: ['timeline'] } }],
      activeGroup: 'c',
    };
    const dock = sanitizeDock(raw)!;
    expect(panelsIn(dock)).toEqual(['map', 'inspector']);
    const leaves = (dock.grid.root as { data: { data: { activeView?: string } }[] }).data;
    expect(leaves).toHaveLength(2);
    expect(leaves[0]!.data.activeView).toBe('map');
    expect(dock.panels.inspector!.renderer).toBe('always');
    expect('floatingGroups' in dock).toBe(false);
    expect(dock.activeGroup).toBeUndefined();
    expect(sanitizeDock({ grid: { orientation: 'HORIZONTAL', root: { type: 'branch', data: [] } }, panels: {} })).toBeNull();
    expect(sanitizeDock('{}')).toBeNull();
  });

  it('wraps a lone group in a branch', () => {
    const dock = sanitizeDock({ grid: { orientation: 'VERTICAL', root: { type: 'leaf', data: { id: 'g', views: ['stage'] } } }, panels: { stage: {} } })!;
    expect(dock.grid.root.type).toBe('branch');
    expect(panelsIn(dock)).toEqual(['stage']);
  });

  it('reads back stored layouts, falling back to the built-in ones', () => {
    expect(normalizeLayouts(undefined)).toEqual(defaultLayouts());
    expect(normalizeLayouts({ version: LAYOUTS_VERSION + 1, list: [] })).toEqual(defaultLayouts());
    const edited = factoryDock('edit');
    const l = normalizeLayouts({
      version: 1,
      list: [
        { id: 'scene', dock: { broken: true } },
        { id: 'edit', dock: edited },
        { id: 'mine', name: '  Mine  ', dock: edited },
        { id: 'mine', name: 'Again', dock: edited },
        { id: 'nameless', name: ' ', dock: edited },
        { id: 'empty', name: 'Empty', dock: null },
      ],
      active: 'mine',
      hiddenPreviews: ['dev-a', 'dev-a', 3],
    });
    expect(l.list.map((x) => x.id)).toEqual(['scene', 'edit', 'operator', 'mine']);
    // A broken built-in one goes back to the factory.
    expect(l.list[0]!.dock).toBeNull();
    expect(l.list[1]!.dock).toEqual(edited);
    expect(l.list[3]!.name).toBe('Mine');
    expect(l.active).toBe('mine');
    expect(l.hiddenPreviews).toEqual(['dev-a']);
    expect(normalizeLayouts({ version: 1, list: [], active: 'nowhere' }).active).toBe('scene');
  });

  it('saves, resets and deletes layouts', () => {
    let l = defaultLayouts();
    const dock: DockJson = factoryDock('operator');
    l = replaceActiveDock(l, dock);
    expect(activeLayout(l).dock).toBe(dock);
    expect(resetLayout(l, 'scene').list[0]!.dock).toBeNull();
    expect(dockOf(resetLayout(l, 'scene').list[0]!)).toEqual(factoryDock('scene'));
    expect(saveAs(l, '  ', dock, 'x')).toBeNull();
    l = saveAs(l, 'Rodaje', dock, 'x')!;
    expect(l.active).toBe('x');
    expect(saveAs(l, 'Otra', dock, 'x')).toBeNull();
    expect(deleteLayout(l, 'scene')).toBe(l);
    const gone = deleteLayout(l, 'x');
    expect(gone.list.map((x) => x.id)).toEqual([...BUILT_IN]);
    expect(gone.active).toBe('scene');
    let full = defaultLayouts();
    for (let i = 0; i < CUSTOM_MAX; i++) full = saveAs(full, `n${i}`, dock, `id${i}`)!;
    expect(saveAs(full, 'one more', dock, 'last')).toBeNull();
  });

  it('switches device previews on and off', () => {
    let l = setPreviewShown(defaultLayouts(), 'dev-a', false);
    l = setPreviewShown(l, 'dev-a', false);
    expect(l.hiddenPreviews).toEqual(['dev-a']);
    expect(setPreviewShown(l, 'dev-a', true).hiddenPreviews).toEqual([]);
  });

  it('finds a splitter by its position and puts it back as the built-in layout has it', () => {
    const ref = factoryDock('scene');
    const root = ref.grid.root as DockBranch;
    const left = root.data[0]!.size!;
    // The splitter between the two columns, halfway down.
    expect(splitAt(ref, left, 100)).toEqual({ path: [], index: 0 });
    // Inside the left column: the splitter between the stage and the timeline.
    const stageH = (root.data[0] as DockBranch).data[0]!.size!;
    expect(splitAt(ref, 50, stageH)).toEqual({ path: [0], index: 0 });
    expect(splitAt(ref, left / 2, stageH / 2)).toBeNull();

    // Moved: the left column 200 px narrower, the right one wider.
    const moved = structuredClone(ref);
    const mroot = moved.grid.root as DockBranch;
    mroot.data[0]!.size = left - 200;
    mroot.data[1]!.size = root.data[1]!.size! + 200;
    const back = resetSplit(moved, { path: [], index: 0 }, ref);
    expect((back.grid.root as DockBranch).data[0]!.size).toBe(left);
    expect(moved.grid.root).not.toBe(back.grid.root);

    // No such split in the reference, or no reference: halves.
    const halves = resetSplit(moved, { path: [], index: 0 }, null);
    const [a, b] = (halves.grid.root as DockBranch).data.map((n) => n.size!);
    expect(a).toBe(b);
  });

  it('keeps the sizes inside a side in step with it', () => {
    const ref = factoryDock('edit');
    const moved = structuredClone(ref);
    const root = moved.grid.root as DockBranch;
    // Halve the left column: the rows inside it are heights and keep theirs.
    const before = (root.data[0] as DockBranch).data.map((n) => n.size);
    const back = resetSplit(moved, { path: [], index: 0 }, null);
    expect(((back.grid.root as DockBranch).data[0] as DockBranch).data.map((n) => n.size)).toEqual(before);
    expect(resetSplit(moved, { path: [9], index: 0 }, null)).toBe(moved);
  });
});
