// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's panels. Each one is rendered once, into a node of its own, and
// the dock or the phone layout only moves that node around: hiding a panel,
// changing layout or crossing to the phone width keeps what is half typed,
// scrolled or playing in it. The panels the editor's later blocks fill are, for
// now, only their name.
import type { Demo } from './demo.ts';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Device, SystemPack } from '@simulacrum/core';
import type { ActorHost } from '../actor/host.ts';
import { InputController } from '../actor/input.ts';
import { Stage } from '../actor/stage.tsx';
import type { MediaStore } from '../ports/mediaFiles.ts';
import { MediaPanel } from './MediaPanel.tsx';
import { VariablesPanel } from './VariablesPanel.tsx';
import type { Rehearsal } from './rehearsal.ts';
import { t } from '../i18n.ts';
import type { Layouts, PanelId } from './layouts.ts';
import { InspectorPanel } from './InspectorPanel.tsx';
import { MapPanel } from './MapPanel.tsx';
import { ScreenPanel } from './ScreenPanel.tsx';
import { TimelinePanel } from './TimelinePanel.tsx';
import { TakesPanel } from './TakesPanel.tsx';
import { TrackingPanel } from './TrackingPanel.tsx';
import type { EditorStore } from './store.ts';
import type { Deliveries } from '../net/delivery.ts';
import type { LiveStage } from '../net/liveStage.ts';
import { OperatorPanel } from './OperatorPanel.tsx';
import { SystemPanel } from './SystemPanel.tsx';
import { previewLayout, type Rect } from './previewGrid.ts';
import { waitsOf } from './waits.ts';

export interface EditorSettings {
  /** What a preview does while nobody sees it (Settings, "previews ocultas"). */
  hiddenPreviews: 'paused' | 'active';
  previewFps: 30 | 60;
}

/**
 * Said when the editor opens (board U): another tab edits this project, so
 * this one only shows it; or the project came from an older format.
 */
export type StartupNotice = { code: 'readOnly' } | { code: 'migrated'; from: number };

/** The project as this tab holds it: kept in the browser or not, and its media that do not load. */
export interface EditorSession {
  /** False when the browser keeps nothing (no IndexedDB): the example, for this visit. */
  stored: boolean;
  /** "Editar aquí": the other tab saves and lets go, and this one reloads to edit. */
  takeOver(): void;
  /** Ids of media whose file this browser does not have. */
  missing: Signal<string[]>;
  /** The example's media being copied into this browser, with the editor already drawn (2026-12-28); `done` -1: copied, and the previews take them after Reiniciar. */
  copying: Signal<{ done: number; of: number } | null>;
  /** The example's demo playing back, from Home's "Ver la demo" (2026-12-28); null once something else plays. */
  demo: Signal<Demo | null>;
  retryMissing(): Promise<void>;
}

export interface EditorContext {
  /** The project being edited, its history and what is selected. */
  store: EditorStore;
  /** The project's files in this browser (OPFS). */
  files: MediaStore;
  packFor(systemId: string, type?: Device['type']): SystemPack | null;
  layouts: Signal<Layouts>;
  /** Panels on screen right now: in the dock, the tab shown in its group. */
  visible: Signal<ReadonlySet<PanelId>>;
  settings: ReadonlySignal<EditorSettings>;
  startup: Signal<StartupNotice | null>;
  session: EditorSession;
  /** The scene clock of the previews: Iniciar, Parar, Reiniciar, Saltar a, and the take they play. */
  rehearsal: Rehearsal;
  /** "Enviar a dispositivos" and the active scene (boards L, BB). */
  deliveries: Deliveries;
  /** The real devices in the simulation: their clock, replicas, logs and the operator's panel (board E). */
  live: LiveStage;
}

export const panelName = (id: PanelId): string => t.panels[id];

const nodes = new Map<PanelId, HTMLElement>();

/** The panel's own node, rendered the first time it is asked for. */
export function panelNode(id: PanelId, ctx: EditorContext): HTMLElement {
  let node = nodes.get(id);
  if (!node) {
    node = document.createElement('div');
    node.className = 'sim-panel';
    node.dataset.panel = id;
    nodes.set(id, node);
    render(<PanelBody id={id} ctx={ctx} />, node);
  }
  return node;
}

/** Where a panel shows outside the dock (the phone layout). One slot per panel at a time. */
export function PanelSlot({ id, ctx }: { id: PanelId; ctx: EditorContext }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = ref.current!;
    const node = panelNode(id, ctx);
    host.appendChild(node);
    return () => {
      if (node.parentNode === host) host.removeChild(node);
    };
  }, [id]);
  return <div ref={ref} class="sim-panel-slot" />;
}

function PanelBody({ id, ctx }: { id: PanelId; ctx: EditorContext }) {
  if (id === 'stage') return <StagePanel ctx={ctx} />;
  if (id === 'map') return <MapPanel ctx={ctx} />;
  if (id === 'screen') return <ScreenPanel ctx={ctx} />;
  if (id === 'inspector') return <InspectorPanel ctx={ctx} />;
  if (id === 'media') return <MediaPanel ctx={ctx} />;
  if (id === 'variables') return <VariablesPanel ctx={ctx} />;
  if (id === 'timeline') return <TimelinePanel ctx={ctx} />;
  if (id === 'takes') return <TakesPanel ctx={ctx} />;
  if (id === 'operator') return <OperatorPanel ctx={ctx} />;
  if (id === 'system') return <SystemPanel ctx={ctx} />;
  if (id === 'tracking') return <TrackingPanel ctx={ctx} />;
  return (
    <div class="sim-placeholder" aria-label={panelName(id)}>
      {panelName(id)}
    </div>
  );
}

/**
 * The scene's devices live, each in its preview: a grid that fits the panel
 * (the panel scrolls when there are too many), or one enlarged and the rest in
 * a strip. The tiles stay in one list in the same order, so enlarging one or
 * resizing the panel moves the previews and never rebuilds them.
 */
function StagePanel({ ctx }: { ctx: EditorContext }) {
  const project = ctx.store.project.value;
  const scene = ctx.store.scene.value;
  const hidden = ctx.layouts.value.hiddenPreviews;
  const seen = ctx.visible.value.has('stage');
  const active = seen || ctx.settings.value.hiddenPreviews === 'active';
  const devices = scene.participants.map((p) => project.devices.find((d) => d.id === p.deviceId)).filter((d): d is Device => d !== undefined && !hidden.includes(d.id));
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [focus, setFocus] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [devices.length === 0]);
  const index = devices.findIndex((d) => d.id === focus);
  if (devices.length === 0) return <p class="sim-empty">{t.noDevices}</p>;
  const layout = previewLayout(
    devices.map((d) => ({ w: d.profile.width, h: d.profile.height })),
    size,
    index >= 0 ? index : null,
  );
  const toggle = (id: string) => setFocus((f) => (f === id ? null : id));
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || index < 0) return;
    e.stopPropagation();
    const id = devices[index]!.id;
    setFocus(null);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-preview="${CSS.escape(id)}"] button`)?.focus());
  };
  return (
    <div ref={box} class="sim-stage-panel" onKeyDown={onKey}>
      <div class="sim-stage-tiles" style={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
        {devices.map((d, i) => (
          <PreviewTile key={d.id} device={d} ctx={ctx} active={active} rect={layout.rects[i]!} enlarged={i === index} onToggle={() => toggle(d.id)} />
        ))}
      </div>
    </div>
  );
}

/** Running previews, by device: the browser tests read them. */
export const previews = new Map<string, ActorHost>();

interface TileProps {
  device: Device;
  ctx: EditorContext;
  active: boolean;
  rect: Rect;
  enlarged: boolean;
  onToggle(): void;
}

function PreviewTile({ device, ctx, active, rect, enlarged, onToggle }: TileProps) {
  // The rehearsal owns the device's preview: it starts, stops and jumps them all together.
  // A device playing on real hardware shows its replica: what it has on screen, not a simulation of it.
  const replica = ctx.live.replicas.value.get(device.id) ?? null;
  const host = replica ?? ctx.rehearsal.hosts.value.get(device.id) ?? null;
  useEffect(() => {
    host?.setDrawing(active);
    return () => host?.setDrawing(false);
  }, [host, active]);
  // Touches and keys on the preview go to its device, as the actor's would (design of 2026-12-23).
  const screen = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState<InputController | null>(null);
  useEffect(() => {
    if (!host || !screen.current) return;
    const enabled = () => !ctx.live.replicas.peek().has(device.id) && ctx.rehearsal.replaying.peek() === null && !ctx.rehearsal.atStart.peek();
    const c = new InputController(host, screen.current, { enabled });
    setInput(c);
    return () => {
      c.dispose();
      setInput(null);
    };
  }, [host]);
  const waiting = ctx.rehearsal.atStart.value && !replica;
  const takes = !replica && ctx.rehearsal.replaying.value === null && !waiting;
  const hasBack = device.type === 'phone' || device.type === 'tablet';
  return (
    <figure class="sim-preview" data-preview={device.id} data-live={replica ? '' : undefined} data-enlarged={enlarged || undefined} style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}>
      <figcaption>
        <span title={device.name}>{device.name}</span>
        {hasBack && (
          <button type="button" disabled={!takes} title={t.previewBackHint} onClick={() => input?.back()}>
            {t.previewBack}
          </button>
        )}
        <button type="button" aria-pressed={enlarged} aria-label={enlarged ? t.shrinkPreview(device.name) : t.enlargePreview(device.name)} onClick={onToggle}>
          {enlarged ? t.shrink : t.enlarge}
        </button>
      </figcaption>
      <div
        ref={screen}
        class="sim-preview-screen"
        tabIndex={host && !replica ? 0 : -1}
        role="application"
        aria-label={t.previewInput(device.name)}
        title={waiting ? t.previewStartFirst : undefined}
        data-takes-input={takes || undefined}
      >
        {host && active && (
          <Stage
            host={host}
            pack={ctx.packFor(device.profile.systemId, device.type)}
            files={ctx.files}
            contained
            pressed={input?.pressed.value ?? null}
            pressedKey={input?.pressedKey.value ?? null}
            notificationPressed={input?.notificationPressed.value ?? false}
          />
        )}
      </div>
      {host && active && takes && ctx.rehearsal.clock.value.running && <PreviewWaits ctx={ctx} host={host} deviceId={device.id} />}
    </figure>
  );
}

/**
 * Under a preview, with the clock running, what it waits for (2026-12-28),
 * and the elements a touch moves on marked lightly. Only in the editor.
 */
function PreviewWaits({ ctx, host, deviceId }: { ctx: EditorContext; host: ActorHost; deviceId: string }) {
  void host.frame.value;
  const scene = ctx.store.scene.value;
  const participant = scene.participants.find((p) => p.deviceId === deviceId);
  if (!participant) return null;
  const waits = waitsOf(participant, scene, host.state);
  const text = waits.length === 0 ? t.waits.none : t.waits.list(waits.map((w) => t.waits.one(w)));
  const touched = waits.flatMap((w) => (w.kind === 'touch' && w.elementId ? [w.elementId] : []));
  const sel = (id: string) => `[data-preview="${CSS.escape(deviceId)}"] [data-element="${CSS.escape(id)}"]`;
  return (
    <>
      {touched.length > 0 && <style>{`${touched.map(sel).join(',')}{outline:1px dashed var(--sim-accent);outline-offset:1px}`}</style>}
      <p class="sim-preview-waits" data-waits={waits.length} title={text}>
        {text}
      </p>
    </>
  );
}
