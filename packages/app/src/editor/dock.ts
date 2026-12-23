// SPDX-License-Identifier: GPL-3.0-or-later
// The dock: dockview-core with simulacrum's own layer on top. Tabs without a
// close button (a panel is hidden from the Panels menu or the tab's menu), no
// floating groups and no popout windows, every panel kept alive while hidden
// or moved, keyboard reach (F6 between groups, arrows between tabs, splitters
// moved with the arrows, back to their place with a double click or Enter)
// and the layout saved to the user as it changes.
// Keyboard navigation and keyboard docking are paid modules of dockview, so
// they are not set here: this layer does its own.
import * as dvModule from 'dockview-core/dist/dockview-core.js';
import type { DockviewApi, DockviewGroupPanel, GroupPanelPartInitParameters, IContentRenderer, IDockviewPanel, ITabRenderer, SerializedDockview, TabPartInitParameters } from 'dockview-core';
import { signal } from '@preact/signals';
import { t } from '../i18n.ts';
import { dockOf, factoryDock, isBuiltIn, isPanel, panelState, resetSplit, sanitizeDock, splitAt, type DockJson, type PanelId, type SavedLayout } from './layouts.ts';
import { panelName, panelNode, type EditorContext } from './panels.tsx';

type Place = { with: string[]; direction?: 'left' | 'right' | 'above' | 'below' };

/**
 * Where a panel goes the first time it is shown, when it has no place of its
 * own: Tomas under the operator or the Inspector, so the clock of the timeline
 * and the attempts are seen together. Without one, the active group.
 */
const FIRST_PLACE: Partial<Record<PanelId, Place>> = {
  takes: { with: ['operator', 'inspector'], direction: 'below' },
  // Next to the Inspector or the operator, as another tab: it edits the device on show.
  tracking: { with: ['inspector', 'operator'] },
};

// The UMD build is a CommonJS module; the bundler hands it over as the namespace or as its default export.
const dv = ((dvModule as { createDockview?: unknown }).createDockview ? dvModule : (dvModule as unknown as { default: typeof dvModule }).default) as typeof dvModule;

/** Where the tab's menu opens and for which panel. */
export interface TabMenuRequest {
  panel: PanelId;
  x: number;
  y: number;
  /** Element to give the focus back to when the menu closes. */
  returnTo: HTMLElement | null;
}

/** A place to move a panel to, as the tab's menu offers it. */
export type MoveTarget = { group: string } | { side: 'right' | 'below' };

const SASH_STEP = 16;

class PanelContent implements IContentRenderer {
  readonly element = document.createElement('div');
  private node: HTMLElement;
  constructor(id: PanelId, ctx: EditorContext) {
    this.element.className = 'sim-panel-slot';
    this.node = panelNode(id, ctx);
  }
  init(_: GroupPanelPartInitParameters): void {
    this.element.appendChild(this.node);
  }
  dispose(): void {
    if (this.node.parentNode === this.element) this.element.removeChild(this.node);
  }
}

class PanelTab implements ITabRenderer {
  readonly element = document.createElement('span');
  constructor() {
    this.element.className = 'sim-tab';
  }
  init(params: TabPartInitParameters): void {
    this.element.textContent = params.title;
    params.api.onDidTitleChange((e) => (this.element.textContent = e.title));
  }
}

export class DockShell {
  readonly api: DockviewApi;
  /** Set when the saved layout could not be opened and the built-in one was used. */
  readonly failed = signal(false);
  private loading = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly ctx: EditorContext,
    private readonly options: {
      /** The dock changed (moved, resized, a panel shown or hidden): keep it in the active layout. */
      onChange(dock: DockJson): void;
      openTabMenu(request: TabMenuRequest): void;
    },
  ) {
    this.api = dv.createDockview(root, {
      theme: dv.themeDark,
      className: 'sim-dock',
      disableFloatingGroups: true,
      createComponent: ({ name }) => new PanelContent(name as PanelId, ctx),
      createTabComponent: () => new PanelTab(),
      // dockview calls this on right click and on a long touch; the menu is ours, with real buttons.
      getTabContextMenuItems: ({ panel, event }) => {
        event.preventDefault();
        if (isPanel(panel.id)) this.options.openTabMenu({ panel: panel.id, x: event.clientX, y: event.clientY, returnTo: panel.group.element.querySelector<HTMLElement>(`[data-tab-panel-id="${panel.id}"]`) });
        return [];
      },
      announcements: true,
      messages: {
        panelOpened: t.panelOpened,
        panelClosed: t.panelClosed,
        groupMaximized: t.groupMaximized,
        groupRestored: t.groupRestored,
      },
    });
    const api = this.api;
    const subs = [
      api.onDidLayoutChange(() => this.changed()),
      api.onDidActivePanelChange(() => this.refresh()),
      api.onDidAddPanel(() => this.refresh()),
      api.onDidRemovePanel(() => this.refresh()),
    ];
    this.off.push(() => subs.forEach((s) => s.dispose()));
    const keys = (e: KeyboardEvent) => this.onKey(e);
    root.addEventListener('keydown', keys);
    this.off.push(() => root.removeEventListener('keydown', keys));
    const reset = (e: MouseEvent) => {
      const sash = (e.target as HTMLElement).closest<HTMLElement>('.dv-sash');
      if (sash) this.resetSash(sash);
    };
    root.addEventListener('dblclick', reset);
    this.off.push(() => root.removeEventListener('dblclick', reset));
    const ro = new ResizeObserver(() => api.layout(root.clientWidth, root.clientHeight));
    ro.observe(root);
    this.off.push(() => ro.disconnect());
  }

  dispose(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    for (const f of this.off.splice(0)) f();
    this.api.dispose();
  }

  /** Opens a layout. When dockview cannot read it, the built-in one takes its place. */
  load(layout: SavedLayout): void {
    this.loading++;
    try {
      this.apply(dockOf(layout));
      this.failed.value = false;
    } catch {
      this.api.clear();
      this.apply(factoryDock(isBuiltIn(layout.id) ? layout.id : 'scene'));
      this.failed.value = true;
    } finally {
      // dockview reports the layout change after fromJSON returns; that one is not the user's.
      setTimeout(() => this.loading--, 0);
    }
    this.refresh();
  }

  private apply(dock: DockJson): void {
    this.api.fromJSON(dock as unknown as SerializedDockview, { reuseExistingPanels: true });
    for (const p of this.api.panels) if (isPanel(p.id)) p.api.setTitle(panelName(p.id));
  }

  /** The dock as it is, cleaned as storage keeps it. */
  current(): DockJson | null {
    return sanitizeDock(this.api.toJSON());
  }

  shown(): PanelId[] {
    return this.api.panels.map((p) => p.id).filter(isPanel);
  }

  /**
   * Hides a panel, or shows it again where it was: with the panels it shared a group with or, if it was alone, beside the group it was next to.
   * `moveFocus`: hidden from the keyboard (its tab's menu), the focus goes to the tab shown in its place, or to the next group's.
   */
  setShown(id: PanelId, on: boolean, moveFocus = false): void {
    const panel = this.api.getPanel(id);
    if (!on) {
      if (panel) {
        const group = panel.group;
        const at = this.groupOrder().indexOf(group);
        this.places.set(id, this.placeOf(panel));
        panel.api.close();
        if (moveFocus) {
          const order = this.groupOrder();
          const next = order.includes(group) ? group : order[Math.min(at, order.length - 1)];
          // At once, so that the focus never rests on the page between the two tabs.
          if (next?.activePanel) this.focusTab(next.activePanel, true);
        }
      }
      return;
    }
    if (panel) {
      panel.api.setActive();
      return;
    }
    const s = panelState(id);
    const place = this.places.get(id) ?? FIRST_PLACE[id];
    const anchor = place?.with.map((p) => this.api.getPanel(p)).find((p) => p !== undefined);
    let position: Parameters<DockviewApi['addPanel']>[0]['position'];
    if (anchor) position = place!.direction ? { referenceGroup: anchor.group, direction: place!.direction } : { referenceGroup: anchor.group };
    else if (this.api.activeGroup ?? this.api.groups[0]) position = { referenceGroup: (this.api.activeGroup ?? this.api.groups[0])! };
    this.api.addPanel({ id, component: s.contentComponent, tabComponent: s.tabComponent, title: panelName(id), renderer: 'always', ...(position ? { position } : {}) });
  }

  /** Where each panel hidden in this session was, to show it there again. */
  private readonly places = new Map<PanelId, Place>();

  private placeOf(panel: IDockviewPanel): { with: string[]; direction?: 'left' | 'right' | 'above' | 'below' } {
    const others = panel.group.panels.filter((p) => p !== panel).map((p) => p.id);
    if (others.length > 0) return { with: others };
    // Alone in its group: the group it touches, and on which side of it it was.
    const r = panel.group.element.getBoundingClientRect();
    const near = (a: number, b: number) => Math.abs(a - b) <= 6;
    for (const g of this.api.groups) {
      if (g === panel.group) continue;
      const o = g.element.getBoundingClientRect();
      const ids = g.panels.map((p) => p.id);
      if (near(o.right, r.left) || near(o.right + 4, r.left)) return { with: ids, direction: 'right' };
      if (near(o.left, r.right) || near(o.left, r.right + 4)) return { with: ids, direction: 'left' };
      if (near(o.bottom, r.top) || near(o.bottom + 4, r.top)) return { with: ids, direction: 'below' };
      if (near(o.top, r.bottom) || near(o.top, r.bottom + 4)) return { with: ids, direction: 'above' };
    }
    return { with: [] };
  }

  /** Groups other than the panel's own, named by the panels they show. */
  moveTargets(id: PanelId): { group: string; names: string }[] {
    const panel = this.api.getPanel(id);
    return this.api.groups.filter((g) => g !== panel?.group).map((g) => ({ group: g.id, names: g.panels.map((p) => panelName(p.id as PanelId)).join(', ') }));
  }

  /** Whether the panel shares its group (it can then split off into a new one). */
  canSplit(id: PanelId): boolean {
    return (this.api.getPanel(id)?.group.panels.length ?? 0) > 1;
  }

  move(id: PanelId, target: MoveTarget): void {
    const panel = this.api.getPanel(id);
    if (!panel) return;
    if ('group' in target) {
      const group = this.api.groups.find((g) => g.id === target.group);
      if (group) panel.api.moveTo({ group, position: 'center' });
    } else {
      panel.api.moveTo({ group: panel.group, position: target.side === 'right' ? 'right' : 'bottom' });
    }
    panel.api.setActive();
    this.focusTab(panel);
  }

  private changed(): void {
    this.refresh();
    if (this.loading > 0) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const dock = this.current();
      if (dock) this.options.onChange(dock);
    }, 400);
  }

  /** Which panels are on screen, and the keyboard's way in: the shown tab of each group and the splitters. */
  private refresh(): void {
    const visible = new Set<PanelId>();
    for (const g of this.api.groups) {
      const active = g.activePanel;
      if (active && isPanel(active.id)) visible.add(active.id);
    }
    const before = this.ctx.visible.value;
    if (before.size !== visible.size || [...visible].some((v) => !before.has(v))) this.ctx.visible.value = visible;
    for (const tab of this.root.querySelectorAll<HTMLElement>('.dv-tab')) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
    for (const sash of this.root.querySelectorAll<HTMLElement>('.dv-sash')) {
      if (sash.tabIndex !== 0) {
        sash.tabIndex = 0;
        sash.setAttribute('role', 'separator');
        sash.setAttribute('aria-label', t.sash);
        sash.setAttribute('aria-valuemin', '0');
        sash.setAttribute('aria-valuemax', '100');
        const horizontal = sash.parentElement?.parentElement?.classList.contains('dv-horizontal') ?? false;
        sash.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal');
      }
      sashValue(sash);
    }
  }

  private focusTab(panel: IDockviewPanel, now = false): void {
    const go = () => panel.group.element.querySelector<HTMLElement>(`[data-tab-panel-id="${panel.id}"]`)?.focus();
    if (now) {
      this.refresh();
      go();
    }
    requestAnimationFrame(go);
  }

  private groupOrder(): DockviewGroupPanel[] {
    // Reading order: top to bottom, then left to right.
    return [...this.api.groups].sort((a, b) => {
      const ra = a.element.getBoundingClientRect();
      const rb = b.element.getBoundingClientRect();
      return Math.abs(ra.top - rb.top) > 4 ? ra.top - rb.top : ra.left - rb.left;
    });
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (e.key === 'F6') {
      // To the next group's tab (Shift: the previous one).
      const order = this.groupOrder();
      if (order.length === 0) return;
      const here = order.findIndex((g) => g.element.contains(target));
      const next = order[(here + (e.shiftKey ? -1 : 1) + order.length) % order.length]!;
      const panel = next.activePanel;
      if (panel) {
        e.preventDefault();
        next.api.setActive();
        this.focusTab(panel);
      }
      return;
    }
    const tab = target.closest<HTMLElement>('.dv-tab');
    if (tab) {
      const id = tab.dataset.tabPanelId;
      const panel = id ? this.api.getPanel(id) : undefined;
      if (!panel || !isPanel(panel.id)) return;
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        const r = tab.getBoundingClientRect();
        this.options.openTabMenu({ panel: panel.id, x: r.left, y: r.bottom, returnTo: tab });
        return;
      }
      const panels = panel.group.panels;
      const i = panels.indexOf(panel);
      const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? panels.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      const next = panels[(to + panels.length) % panels.length]!;
      next.api.setActive();
      this.focusTab(next);
      return;
    }
    if (target.classList.contains('dv-sash')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.resetSash(target);
      } else this.nudgeSash(target, e);
    }
  }

  /**
   * A splitter back where the layout has it as it comes: a built-in layout's
   * own proportion for that split, or halves when the panels on each side are
   * no longer as they came (or the layout is one the user saved).
   */
  private resetSash(sash: HTMLElement): void {
    const dock = this.api.toJSON() as unknown as DockJson;
    const box = this.root.getBoundingClientRect();
    const r = sash.getBoundingClientRect();
    const at = splitAt(dock, r.left + r.width / 2 - box.left, r.top + r.height / 2 - box.top);
    if (!at) return;
    const active = this.ctx.layouts.value.active;
    const next = resetSplit(dock, at, isBuiltIn(active) ? factoryDock(active) : null);
    if (next === dock) return;
    const focused = document.activeElement === sash;
    const orientation = sash.getAttribute('aria-orientation');
    this.apply(next);
    this.refresh();
    if (!focused || document.activeElement === sash) return;
    // Laid out again with new splitters: the focus goes to the one across the same span, the nearest to where it was.
    const vertical = orientation === 'vertical';
    const spans = (o: DOMRect) => (vertical ? Math.abs(o.top - r.top) < 4 && Math.abs(o.height - r.height) < 4 : Math.abs(o.left - r.left) < 4 && Math.abs(o.width - r.width) < 4);
    const along = (o: DOMRect) => (vertical ? Math.abs(o.left - r.left) : Math.abs(o.top - r.top));
    const again = [...this.root.querySelectorAll<HTMLElement>('.dv-sash')]
      .filter((s) => s.getAttribute('aria-orientation') === orientation && spans(s.getBoundingClientRect()))
      .sort((a, b) => along(a.getBoundingClientRect()) - along(b.getBoundingClientRect()))[0];
    again?.focus();
  }

  /** Arrows move a focused splitter, as dragging it would: dockview only takes the pointer. */
  private nudgeSash(sash: HTMLElement, e: KeyboardEvent): void {
    const horizontal = sash.getAttribute('aria-orientation') === 'vertical';
    const delta = horizontal ? (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0) : e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (delta === 0) return;
    e.preventDefault();
    const r = sash.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const step = delta * SASH_STEP * (e.shiftKey ? 4 : 1);
    const init = { bubbles: true, cancelable: true, pointerId: 99, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    sash.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: x, clientY: y }));
    const at = horizontal ? { clientX: x + step, clientY: y } : { clientX: x, clientY: y + step };
    document.dispatchEvent(new PointerEvent('pointermove', { ...init, ...at }));
    document.dispatchEvent(new PointerEvent('pointerup', { ...init, ...at, buttons: 0 }));
    sashValue(sash);
    sash.focus();
  }
}

/** A focusable splitter says where it is: the share of its split before it, in percent. */
function sashValue(sash: HTMLElement): void {
  const split = sash.parentElement?.parentElement;
  if (!split) return;
  const box = split.getBoundingClientRect();
  const r = sash.getBoundingClientRect();
  const across = sash.getAttribute('aria-orientation') === 'vertical';
  const size = across ? box.width : box.height;
  if (size <= 0) return;
  const at = across ? r.left + r.width / 2 - box.left : r.top + r.height / 2 - box.top;
  const value = String(Math.round(Math.min(100, Math.max(0, (at / size) * 100))));
  if (sash.getAttribute('aria-valuenow') === value) return;
  sash.setAttribute('aria-valuenow', value);
  sash.setAttribute('aria-valuetext', `${value} %`);
}
