// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's frame: the top bar (the scene's devices, undo, redo, the
// history and the Panels menu), and under it the dock or, on a phone, one
// panel at a time with a bar along the bottom and the inspector as a sheet.
// Both show the same panel nodes.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { signal, useSignal } from '@preact/signals';
import { matches } from '../system/shortcuts.ts';
import { usePhone } from '../system/usePhone.ts';
import { t } from '../i18n.ts';
import { writePref } from '../ports/userPrefs.ts';
import { DockShell, type MoveTarget, type TabMenuRequest } from './dock.ts';
import { activeLayout, deleteLayout, isBuiltIn, PANELS, replaceActiveDock, resetLayout, saveAs, setActive, setPreviewShown, type Layouts, type PanelId } from './layouts.ts';
import { PanelSlot, panelName, type EditorContext } from './panels.tsx';
import { usePopover } from './popover.tsx';
import { AddDeviceButton, AddDeviceLayer, SceneMenu } from './ScenesBar.tsx';
import { projectDialog, ProjectDialogs, ProjectMenu, ProjectMoreItems, ProjectNotices, useProjectKeys } from './ProjectMenu.tsx';
import { centralNet } from '../net/central.ts';
import type { EditorStore } from './store.ts';
import { describeStep } from './words.ts';
import { PairDialog, rePairing } from './PairDialog.tsx';
import { useRePairWhenGone } from './OperatorPanel.tsx';
import { ExportLayer } from '../export/ExportLayer.tsx';

export const LAYOUTS_KEY = 'layouts';

/** The dock in use, for the browser tests. */
export const currentDock = signal<DockShell | null>(null);

function store(ctx: EditorContext, next: Layouts): void {
  ctx.layouts.value = next;
  // Without IndexedDB the layouts last for this visit only.
  void writePref(LAYOUTS_KEY, next).catch(() => {});
}


export function EditorApp({ ctx }: { ctx: EditorContext }) {
  const phone = usePhone();
  const [dock, setDock] = useState<DockShell | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const tabMenu = useSignal<TabMenuRequest | null>(null);
  const panelsButton = useRef<HTMLButtonElement>(null);
  useUndoKeys(ctx.store);
  useProjectKeys(ctx);
  useRePairWhenGone(ctx);
  return (
    <div class="sim-editor">
      <header class="sim-topbar">
        <span class="sim-brand">simulacrum</span>
        <SceneMenu ctx={ctx} />
        <DeviceTabs store={ctx.store} />
        {!phone && <AddDeviceButton />}
        <span class="sim-spacer" />
        {!phone && <LayoutSwitch ctx={ctx} dock={dock} />}
        <SaveState store={ctx.store} />
        <UndoButtons store={ctx.store} />
        {/* On a phone one row holds only the scene, its devices and undo: the rest is under Más. */}
        {!phone && <HistoryButton store={ctx.store} />}
        {!phone && <DevicesButton />}
        {!phone && <ProjectMenu ctx={ctx} />}
        {!phone && (
          <button ref={panelsButton} type="button" class="sim-button" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            {t.panelsButton}
          </button>
        )}
      </header>
      <ProjectNotices ctx={ctx} />
      <ExportLayer ctx={ctx} />
      {dock?.failed.value && (
        <p role="status" class="sim-notice">
          {t.layoutFailed}
        </p>
      )}
      {phone ? <PhoneShell ctx={ctx} onPanels={() => setMenuOpen(true)} /> :<DockArea ctx={ctx} onDock={setDock} onTabMenu={(r) => (tabMenu.value = r)} />}
      {menuOpen && (
        <PanelsMenu
          ctx={ctx}
          dock={phone ? null : dock}
          onClose={() => {
            setMenuOpen(false);
            panelsButton.current?.focus();
          }}
        />
      )}
      {tabMenu.value && dock && !phone && <TabMenu request={tabMenu.value} dock={dock} onClose={() => (tabMenu.value = null)} />}
      {/* Dialogs opened from menus that exist in one layout only: drawn here so a resize across the layouts keeps them, with what is typed in them. */}
      <ProjectDialogs ctx={ctx} />
      <AddDeviceLayer ctx={ctx} />
      {rePairing.value && <PairDialog rePair={rePairing.value} onClose={() => (rePairing.value = null)} />}
    </div>
  );
}

function DockArea({ ctx, onDock, onTabMenu }: { ctx: EditorContext; onDock: (d: DockShell | null) => void; onTabMenu: (r: TabMenuRequest) => void }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const shell = new DockShell(root.current!, ctx, {
      onChange: (dock) => store(ctx, replaceActiveDock(ctx.layouts.value, dock)),
      openTabMenu: onTabMenu,
    });
    shell.load(activeLayout(ctx.layouts.value));
    currentDock.value = shell;
    onDock(shell);
    return () => {
      onDock(null);
      if (currentDock.value === shell) currentDock.value = null;
      shell.dispose();
    };
  }, []);
  return <div ref={root} class="sim-dock-area" />;
}

// The phone (board M1): the views most used along the bottom, the rest under "More".
const PHONE_TABS: { id: PanelId | 'more'; label: () => string }[] = [
  { id: 'map', label: () => t.panels.map },
  { id: 'screen', label: () => t.panels.screen },
  { id: 'timeline', label: () => t.timelineShort },
  { id: 'more', label: () => t.more },
];
const PHONE_MORE: PanelId[] = PANELS.filter((p) => p !== 'map' && p !== 'screen' && p !== 'timeline' && p !== 'inspector');

function PhoneShell({ ctx, onPanels }: { ctx: EditorContext; onPanels: () => void }) {
  const [history, setHistory] = useState(false);
  const [view, setView] = useState<PanelId>('map');
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState(false);
  // Selecting a screen, a medium or a variable opens its inspector as a sheet (boards M1 and M4).
  const selection = ctx.store.selection.value;
  // A component of the Sistema panel opens in the panel itself, with Volver (board M3); one of its parts, in the sheet.
  const selected =
    !selection || selection.kind === 'device' || (selection.kind === 'system' && selection.component && !selection.partId)
      ? null
      : selection.kind === 'screen'
        ? selection.screenId
        : selection.kind === 'element'
          ? `element:${selection.elementId}`
        : selection.kind === 'media'
          ? selection.mediaId
          : selection.kind === 'rule'
            ? `rule:${selection.ruleId}:${selection.actionPath?.join('.') ?? ''}`
            : selection.kind === 'scene'
              ? `scene:${ctx.store.sceneId.value}`
              : `${selection.kind}:${selection.id}`;
  // Every select opens it, also of what is already selected (a tap on it); dragging does not select.
  useEffect(() => {
    if (selected) setSheet(true);
  }, [selection]);
  useEffect(() => {
    ctx.visible.value = new Set<PanelId>(sheet ? [view, 'inspector'] : [view]);
  }, [view, sheet]);
  const tabFor = PHONE_MORE.includes(view) ? 'more' : view;
  return (
    <div class="sim-phone">
      <main class="sim-phone-view" aria-label={panelName(view)}>
        <PanelSlot key={view} id={view} ctx={ctx} />
      </main>
      <button type="button" class="sim-sheet-handle" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
        {t.panels.inspector}
      </button>
      {sheet && (
        <section class="sim-sheet" aria-label={t.panels.inspector} onKeyDown={(e) => e.key === 'Escape' && setSheet(false)}>
          <PanelSlot id="inspector" ctx={ctx} />
        </section>
      )}
      {more && (
        <div class="sim-more" role="menu" aria-label={t.more}>
          {PHONE_MORE.map((p) => (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={view === p}
              class="sim-menu-item"
              onClick={() => {
                setView(p);
                setMore(false);
              }}
            >
              {panelName(p)}
            </button>
          ))}
          {/* On a phone the top bar has room for the scene, its devices and undo only: the rest lives here. */}
          <button
            type="button"
            role="menuitem"
            class="sim-menu-item sim-more-first"
            onClick={() => {
              setMore(false);
              setHistory(true);
            }}
          >
            {t.history}
          </button>
          <button
            type="button"
            role="menuitem"
            class="sim-menu-item"
            onClick={() => {
              setMore(false);
              onPanels();
            }}
          >
            {t.panelsButton}
          </button>
          <ProjectMoreItems ctx={ctx} onPicked={() => setMore(false)} />
        </div>
      )}
      {history && <HistoryPanel store={ctx.store} onClose={() => setHistory(false)} />}
      <nav class="sim-phone-nav">
        {PHONE_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-current={tabFor === tab.id ? 'page' : undefined}
            aria-expanded={tab.id === 'more' ? more : undefined}
            data-project-entry={tab.id === 'more' ? '' : undefined}
            onClick={() => {
              if (tab.id === 'more') setMore(!more);
              else {
                setView(tab.id);
                setMore(false);
              }
            }}
          >
            {tab.label()}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** "Dispositivos" in sight (2026-12-28), with how many are linked: pairing, sending and entering are there. */
function DevicesButton() {
  const linked = centralNet().peers.value.filter((s) => s.open.value).length;
  return (
    <button type="button" class="sim-button" aria-haspopup="dialog" data-devices-button onClick={() => (projectDialog.value = 'devices')}>
      {linked > 0 ? t.dv.buttonLinked(linked) : t.dv.title}
    </button>
  );
}

/**
 * The layouts, always in sight (2026-12-28): the built-in ones as a row of
 * buttons, and a saved one, when it is the one shown, beside them. The rest
 * of the layouts are kept and saved under Paneles.
 */
function LayoutSwitch({ ctx, dock }: { ctx: EditorContext; dock: DockShell | null }) {
  const layouts = ctx.layouts.value;
  const open = (id: string) => {
    if (ctx.layouts.peek().active === id) return;
    const next = setActive(ctx.layouts.value, id);
    store(ctx, next);
    dock?.load(activeLayout(next));
  };
  const custom = isBuiltIn(layouts.active) ? null : layouts.list.find((l) => l.id === layouts.active);
  // A narrow window shows the same as a list (CSS chooses): the scene and its devices keep their room.
  return (
    <>
    <label class="sim-layout-pick">
      <span class="sim-visually-hidden">{t.layoutsHeading}</span>
      <select class="sim-input" value={layouts.active} onChange={(e) => open((e.target as HTMLSelectElement).value)}>
        {layouts.list.map((l) => (
          <option key={l.id} value={l.id}>
            {isBuiltIn(l.id) ? t.layouts[l.id] : l.name}
          </option>
        ))}
      </select>
    </label>
    <div role="group" aria-label={t.layoutsHeading} class="sim-segmented sim-layout-switch">
      {(['scene', 'edit', 'operator'] as const).map((id) => (
        <button key={id} type="button" class="sim-segment" aria-pressed={layouts.active === id} title={t.layoutTips[id]} data-layout={id} onClick={() => open(id)}>
          {t.layouts[id]}
        </button>
      ))}
      {custom && (
        <button type="button" class="sim-segment" aria-pressed="true" data-layout={custom.id}>
          {custom.name}
        </button>
      )}
    </div>
    </>
  );
}

function PanelsMenu({ ctx, dock, onClose }: { ctx: EditorContext; dock: DockShell | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  const [, redraw] = useState(0);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const layouts = ctx.layouts.value;
  const shown = new Set(dock?.shown() ?? []);
  const devices = ctx.store.scene.value.participants.map((p) => ctx.store.project.value.devices.find((d) => d.id === p.deviceId)).filter((d) => d !== undefined);
  const open = (id: string) => {
    const next = setActive(ctx.layouts.value, id);
    store(ctx, next);
    dock?.load(activeLayout(next));
    redraw((n) => n + 1);
  };
  const layoutName = (id: string, n: string) => (isBuiltIn(id) ? t.layouts[id] : n);
  return (
    <div ref={ref} role="dialog" aria-label={t.panelsHeading} class="sim-popover sim-panels-menu">
      {dock && (
        <fieldset>
          <legend>{t.panelsHeading}</legend>
          {PANELS.map((p) => (
            <label key={p} class="sim-check">
              <input
                type="checkbox"
                checked={shown.has(p)}
                onChange={(e) => {
                  dock.setShown(p, (e.target as HTMLInputElement).checked);
                  redraw((n) => n + 1);
                }}
              />
              {panelName(p)}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>{t.previewsHeading}</legend>
        {devices.map((d) => (
          <label key={d.id} class="sim-check">
            <input type="checkbox" checked={!layouts.hiddenPreviews.includes(d.id)} onChange={(e) => store(ctx, setPreviewShown(ctx.layouts.value, d.id, (e.target as HTMLInputElement).checked))} />
            {d.name}
          </label>
        ))}
      </fieldset>
      {dock && (
        <fieldset>
          <legend>{t.layoutsHeading}</legend>
          {layouts.list.map((l) => (
            <div key={l.id} class="sim-layout-row">
              <label class="sim-check">
                <input type="radio" name="sim-layout" checked={layouts.active === l.id} onChange={() => open(l.id)} />
                {layoutName(l.id, l.name)}
              </label>
              {!isBuiltIn(l.id) && (
                <button
                  type="button"
                  class="sim-link"
                  aria-label={t.deleteLayoutNamed(l.name)}
                  onClick={() => {
                    const wasActive = ctx.layouts.value.active === l.id;
                    const next = deleteLayout(ctx.layouts.value, l.id);
                    store(ctx, next);
                    if (wasActive) dock.load(activeLayout(next));
                    redraw((n) => n + 1);
                  }}
                >
                  {t.deleteLayout}
                </button>
              )}
            </div>
          ))}
          {naming ? (
            <form
              class="sim-layout-row"
              onSubmit={(e) => {
                e.preventDefault();
                const current = dock.current();
                const next = current && saveAs(ctx.layouts.value, name, current, `user-${Date.now().toString(36)}`);
                if (next) {
                  store(ctx, next);
                  setNaming(false);
                  setName('');
                }
              }}
            >
              <input aria-label={t.layoutName} value={name} maxLength={40} onInput={(e) => setName((e.target as HTMLInputElement).value)} autoFocus />
              <button type="submit" class="sim-button">
                {t.save}
              </button>
            </form>
          ) : (
            <button type="button" class="sim-menu-item" onClick={() => setNaming(true)}>
              {t.saveLayout}
            </button>
          )}
          {isBuiltIn(layouts.active) && (
            <button
              type="button"
              class="sim-menu-item"
              onClick={() => {
                const next = resetLayout(ctx.layouts.value, ctx.layouts.value.active);
                store(ctx, next);
                dock.load(activeLayout(next));
                redraw((n) => n + 1);
              }}
            >
              {t.resetLayout}
            </button>
          )}
        </fieldset>
      )}
      <button type="button" class="sim-button" onClick={onClose}>
        {t.close}
      </button>
    </div>
  );
}

function TabMenu({ request, dock, onClose }: { request: TabMenuRequest; dock: DockShell; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = () => {
    onClose();
    request.returnTo?.focus();
  };
  usePopover(ref, close);
  const id = request.panel;
  const act = (target: MoveTarget) => {
    onClose();
    dock.move(id, target);
  };
  // Inside the window, whatever the size of the menu.
  const x = Math.min(request.x, innerWidth - 280);
  const y = Math.min(request.y, innerHeight - 220);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={t.panelOptions(panelName(id))}
      class="sim-popover sim-tab-menu"
      style={{ left: `${Math.max(8, x)}px`, top: `${Math.max(8, y)}px` }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      {dock.moveTargets(id).map((g) => (
        <button key={g.group} type="button" role="menuitem" class="sim-menu-item" onClick={() => act({ group: g.group })}>
          {t.moveNextTo(g.names)}
        </button>
      ))}
      {dock.canSplit(id) && (
        <>
          <button type="button" role="menuitem" class="sim-menu-item" onClick={() => act({ side: 'right' })}>
            {t.moveRight}
          </button>
          <button type="button" role="menuitem" class="sim-menu-item" onClick={() => act({ side: 'below' })}>
            {t.moveBelow}
          </button>
        </>
      )}
      <button
        type="button"
        role="menuitem"
        class="sim-menu-item"
        onClick={() => {
          // Hidden first, the focus already on the tab in its place: closing the menu then has nowhere to send it back to.
          dock.setShown(id, false, true);
          onClose();
        }}
      >
        {t.hidePanel}
      </button>
    </div>
  );
}

const editable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Undo and redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, or as changed in Settings) anywhere but in a text field, which keeps its own undo. */
function useUndoKeys(store: EditorStore): void {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (editable(e.target)) return;
      if (matches(e, 'undo')) store.undo();
      else if (matches(e, 'redo') || matches(e, 'redoAlt')) store.redo();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
}

/** The scene's devices: the tab chosen is the flow the map and the inspector edit (board A). */
function DeviceTabs({ store }: { store: EditorStore }) {
  const project = store.project.value;
  const devices = store.scene.value.participants.map((p) => project.devices.find((d) => d.id === p.deviceId)).filter((d) => d !== undefined);
  const current = store.deviceId.value;
  // On a narrow bar the tabs scroll: keep the chosen one in view.
  useEffect(() => {
    document.querySelector<HTMLElement>(`[data-device-tab="${CSS.escape(current)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = devices.findIndex((d) => d.id === current);
    const next = devices[(i + (e.key === 'ArrowRight' ? 1 : -1) + devices.length) % devices.length];
    if (!next) return;
    store.setDevice(next.id);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-device-tab="${CSS.escape(next.id)}"]`)?.focus());
  };
  return (
    <div role="tablist" aria-label={t.devices} class="sim-device-tabs" onKeyDown={onKey}>
      {devices.map((d) => (
        <button key={d.id} type="button" role="tab" data-device-tab={d.id} aria-selected={d.id === current} tabIndex={d.id === current ? 0 : -1} class="sim-device-tab" onClick={() => store.setDevice(d.id)}>
          {d.name}
        </button>
      ))}
    </div>
  );
}

function SaveState({ store }: { store: EditorStore }) {
  const state = store.saveState.value;
  return (
    <span class="sim-save-state" role="status" data-save={state}>
      {state === 'saved' ? t.saved : state === 'pending' ? t.saving : t.saveFailed}
    </span>
  );
}

function UndoButtons({ store }: { store: EditorStore }) {
  const h = store.history.value;
  const last = h.done.at(-1);
  const next = h.undone.at(-1);
  return (
    <>
      <button type="button" class="sim-button" disabled={!last} title={last ? t.undoNamed(describeStep(last.label, t)) : t.undo} aria-keyshortcuts="Control+Z" onClick={() => store.undo()}>
        {t.undo}
      </button>
      <button type="button" class="sim-button" disabled={!next} title={next ? t.redoNamed(describeStep(next.label, t)) : t.redo} aria-keyshortcuts="Control+Shift+Z" onClick={() => store.redo()}>
        {t.redo}
      </button>
    </>
  );
}

/** Board AL: the session's steps, newest first, and "Volver a este punto" on any of them. */
function HistoryButton({ store }: { store: EditorStore }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" class="sim-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t.history}
      </button>
      {open && (
        <HistoryPanel
          store={store}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function HistoryPanel({ store, onClose }: { store: EditorStore; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopover(ref, onClose);
  const h = store.history.value;
  // Every step with its place: done ones first, then the undone, which can be gone back to too.
  const rows = [...h.done.map((s, i) => ({ step: s, count: i + 1, undone: false })), ...[...h.undone].reverse().map((s, i) => ({ step: s, count: h.done.length + i + 1, undone: true }))].reverse();
  const current = h.done.length;
  return (
    <div ref={ref} role="dialog" aria-label={t.history} class="sim-popover sim-history">
      <p class="sim-hint">{t.historyHint}</p>
      {rows.length === 0 && <p class="sim-hint">{t.historyEmpty}</p>}
      <ol class="sim-history-list">
        {rows.map((r) => (
          <li key={r.count} data-step={r.count} data-current={r.count === current || undefined} data-undone={r.undone || undefined}>
            <span>
              {describeStep(r.step.label, t)}
              {r.undone && <span class="sim-hint"> · {t.undoneStep}</span>}
            </span>
            {r.count !== current && (
              <button type="button" class="sim-link" onClick={() => store.jumpTo(r.count)}>
                {t.backToPoint}
              </button>
            )}
          </li>
        ))}
        <li data-step={0} data-current={current === 0 || undefined}>
          <span>{t.historyOpened}</span>
          {current !== 0 && rows.length > 0 && (
            <button type="button" class="sim-link" onClick={() => store.jumpTo(0)}>
              {t.backToPoint}
            </button>
          )}
        </li>
      </ol>
      <button type="button" class="sim-button" onClick={onClose}>
        {t.close}
      </button>
    </div>
  );
}
