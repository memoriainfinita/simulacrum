// SPDX-License-Identifier: GPL-3.0-or-later
// The editor's panels. Each one is rendered once, into a node of its own, and
// the dock or the phone layout only moves that node around: hiding a panel,
// changing layout or crossing to the phone width keeps what is half typed,
// scrolled or playing in it. The panels the editor's later blocks fill are, for
// now, only their name.
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Signal } from '@preact/signals';
import type { Device, SystemPack } from '@simulacrum/core';
import { ActorHost } from '../actor/host.ts';
import { Stage } from '../actor/stage.tsx';
import { browserClock } from '../ports/clock.ts';
import type { MediaStore } from '../ports/mediaFiles.ts';
import { MediaPanel } from './MediaPanel.tsx';
import { VariablesPanel } from './VariablesPanel.tsx';
import { noStorage } from '../ports/storage.ts';
import { noTransport } from '../ports/transport.ts';
import { t } from '../i18n.ts';
import type { Layouts, PanelId } from './layouts.ts';
import { InspectorPanel } from './InspectorPanel.tsx';
import { MapPanel } from './MapPanel.tsx';
import { ScreenPanel } from './ScreenPanel.tsx';
import type { EditorStore } from './store.ts';
import { previewLayout, type Rect } from './previewGrid.ts';

export interface EditorSettings {
  /** What a preview does while nobody sees it (Settings, "previews ocultas"). */
  hiddenPreviews: 'paused' | 'active';
  previewFps: 30 | 60;
}

/** Said once when the editor opens: the saved copy did not load. */
export type StartupNotice = { code: 'unreadableKept'; key: string } | { code: 'unreadableNotKept' };

export interface EditorContext {
  /** The project being edited, its history and what is selected. */
  store: EditorStore;
  /** The project's files in this browser (OPFS). */
  files: MediaStore;
  packFor(systemId: string): SystemPack | null;
  layouts: Signal<Layouts>;
  /** Panels on screen right now: in the dock, the tab shown in its group. */
  visible: Signal<ReadonlySet<PanelId>>;
  settings: Signal<EditorSettings>;
  startup: Signal<StartupNotice | null>;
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
  const [host, setHost] = useState<ActorHost | null>(null);
  const fps = ctx.settings.value.previewFps;
  // A while after each change to what the device shows, the preview starts again with it.
  const version = ctx.store.previewVersion.value;
  useEffect(() => {
    const project = ctx.store.project.peek();
    const scene = ctx.store.scene.peek();
    let started: ActorHost | null = null;
    let gone = false;
    // A preview of its own: no snapshot, no log and no messages, so the real device and the operator never see it.
    void ActorHost.start({
      project,
      sceneId: scene.id,
      deviceId: device.id,
      takeId: scene.takes[0]?.id ?? null,
      autoStart: true,
      mode: 'preview',
      clock: browserClock,
      transport: noTransport,
      storage: noStorage,
      files: ctx.files,
      fps,
    }).then((h) => {
      h.sounds.muted = true;
      if (gone) {
        h.stop();
        return;
      }
      started = h;
      previews.set(device.id, h);
      setHost(h);
    });
    return () => {
      gone = true;
      if (started) {
        started.stop();
        if (previews.get(device.id) === started) previews.delete(device.id);
      }
    };
  }, [device.id, fps, version]);
  useEffect(() => host?.setDrawing(active), [host, active]);
  return (
    <figure class="sim-preview" data-preview={device.id} data-enlarged={enlarged || undefined} style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}>
      <figcaption>
        <span title={device.name}>{device.name}</span>
        <button type="button" aria-pressed={enlarged} aria-label={enlarged ? t.shrinkPreview(device.name) : t.enlargePreview(device.name)} onClick={onToggle}>
          {enlarged ? t.shrink : t.enlarge}
        </button>
      </figcaption>
      <div class="sim-preview-screen">{host && active && <Stage host={host} pack={ctx.packFor(device.profile.systemId)} files={ctx.files} contained />}</div>
    </figure>
  );
}
