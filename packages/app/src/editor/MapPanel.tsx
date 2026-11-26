// SPDX-License-Identifier: GPL-3.0-or-later
// The Map (board A): one device's flow, a node per screen with its thumbnail
// and an arrow per "Ir a pantalla". Moving a node is one step of the history;
// the arrows come from the rules and are not drawn by hand. React Flow keeps
// the positions during a drag; the project changes once, when it ends.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  applyNodeChanges,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type ReactFlowState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { create, duplicate, mapPositions, moveToTrash, uniqueName, update, type EditLabel, type Participant } from '@simulacrum/core';
import { t } from '../i18n.ts';
import { ANY_NODE, mapModel, NODE_W, positionsToSave, STEP_X, type MapModel, type ScreenNodeData } from './mapModel.ts';
import type { EditorContext } from './panels.tsx';
import type { EditorStore } from './store.ts';
import { ScreenStill, StillContext, stillBase } from './thumbnail.tsx';

/** Below this zoom the nodes are drawn without their thumbnail. */
export const DETAIL_ZOOM = 0.45;
const THUMB_W = 120;
const THUMB_H = 150;
/** Arrow presses closer than this are one step of the history. */
const KEY_BURST_MS = 800;
const FIT = { padding: 0.15, maxZoom: 1 };
/**
 * From this many screens only those in view are drawn. Below it every node is
 * in the page, so Tab reaches all of them (a node out of view cannot take the focus).
 */
export const VISIBLE_ONLY_FROM = 150;

type ScreenNode = Node<ScreenNodeData & { onKey(e: KeyboardEvent, id: string): void; onFocus(id: string): void }, 'screen'>;
type AnyNode = Node<Record<string, never>, 'any'>;
type FlowNode = ScreenNode | AnyNode;

const detailed = (s: ReactFlowState) => s.transform[2] >= DETAIL_ZOOM;
const zoomOf = (s: ReactFlowState) => s.transform[2];

function ScreenNodeView({ id, data, selected }: NodeProps<ScreenNode>) {
  const detail = useStore(detailed);
  const { screen } = data;
  const flags = [data.start && t.startMark, screen.kind === 'overlay' && t.overlayMark, data.unreachable && t.unreachable, data.badges.length > 0 && t.ruleCount(data.badges.length)].filter((x): x is string => typeof x === 'string');
  return (
    <div
      class="sim-map-node"
      data-screen-node={id}
      data-overlay={screen.kind === 'overlay' || undefined}
      data-start={data.start || undefined}
      data-unreachable={data.unreachable || undefined}
      data-selected={selected || undefined}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      aria-label={t.screenNode(screen.name, flags)}
      aria-describedby="sim-map-keys"
      onKeyDown={(e) => data.onKey(e, id)}
      onFocus={() => data.onFocus(id)}
      style={{ width: `${NODE_W}px` }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      {detail ? <ScreenStill screen={screen} width={THUMB_W} height={THUMB_H} /> : <div class="sim-still sim-still-lod" style={{ width: `${THUMB_W}px`, height: `${THUMB_H}px` }} />}
      <div class="sim-map-node-title">
        {data.start && <span class="sim-map-start" aria-hidden="true" title={t.startMark}>▶</span>}
        <span class="sim-map-name" title={screen.name}>
          {screen.name}
        </span>
        {data.unreachable && (
          <span class="sim-map-warn" aria-hidden="true" title={t.unreachable}>
            !
          </span>
        )}
      </div>
      {detail && data.badges.length > 0 && (
        <ul class="sim-map-badges" aria-hidden="true">
          {data.badges.map((b) => (
            <li key={b.ruleId}>{b.text}</li>
          ))}
        </ul>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

function AnyNodeView() {
  return (
    <div class="sim-map-any" aria-label={t.anyScreen}>
      {t.anyScreen}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { screen: ScreenNodeView, any: AnyNodeView };

export function MapPanel({ ctx }: { ctx: EditorContext }) {
  return (
    <ReactFlowProvider>
      <MapView ctx={ctx} />
    </ReactFlowProvider>
  );
}

function refOf(store: EditorStore, screenId: string) {
  return { kind: 'screen' as const, sceneId: store.scene.peek().id, deviceId: store.deviceId.peek(), screenId };
}

let gestures = 0;

/** Saves where a screen goes; the first move of a map placed by itself saves the others too, so none jumps. */
export function moveScreen(store: EditorStore, participant: Participant, screenId: string, to: { x: number; y: number }, gesture = `map-${++gestures}`): void {
  const name = participant.screens.find((s) => s.id === screenId)?.name ?? '';
  const at = mapPositions(participant, STEP_X)[screenId];
  // A click or a tap that did not really move is not an edit.
  if (!at || (Math.round(to.x) === at.x && Math.round(to.y) === at.y)) return;
  for (const p of positionsToSave(participant, screenId, to)) {
    store.apply(update(store.project.peek(), refOf(store, p.screenId), { map: { x: p.x, y: p.y } }), gesture, { code: 'moveMap', params: { name } });
  }
}

/**
 * Saves where the map placed the screens that have no position of their own,
 * as part of `gesture`: inserting or removing a screen would otherwise move
 * every unsaved screen after it.
 */
function freezePositions(store: EditorStore, gesture: string, label: EditLabel): void {
  const participant = store.participant.peek();
  if (!participant) return;
  const positions = mapPositions(participant, STEP_X);
  for (const s of participant.screens) {
    const p = positions[s.id]!;
    if (!p.saved) store.apply(update(store.project.peek(), refOf(store, s.id), { map: { x: p.x, y: p.y } }), gesture, label);
  }
}

/** To the trash, in one step with the positions it would otherwise shift. A refusal only shows its notice. */
export function trashScreen(store: EditorStore, screenId: string): boolean {
  const attempt = moveToTrash(store.project.peek(), refOf(store, screenId), 'probe', new Date().toISOString());
  if (attempt.status !== 'ok') return store.apply(attempt);
  const gesture = `trash-${++gestures}`;
  freezePositions(store, gesture, attempt.change.label);
  return store.apply(moveToTrash(store.project.peek(), refOf(store, screenId), store.ids.next(), new Date().toISOString()), gesture);
}

/** "+ Pantalla": an empty screen beside the last one, selected. */
export function addScreen(store: EditorStore): string | null {
  const participant = store.participant.peek();
  if (!participant) return null;
  const id = store.ids.next();
  const name = uniqueName(t.newScreen, participant.screens.map((s) => s.name));
  const ok = store.apply(
    create(store.project.peek(), { kind: 'participant', sceneId: store.scene.peek().id, deviceId: participant.deviceId }, 'screen', { id, name, kind: 'normal', mode: 'build', elements: [], rules: [] }),
  );
  if (!ok) return null;
  store.select({ kind: 'screen', screenId: id });
  return id;
}

/** A copy next to the original, a little lower and to the right on the map so both show. */
export function duplicateScreen(store: EditorStore, screenId: string): string | null {
  const attempt = duplicate(store.project.peek(), refOf(store, screenId), store.ids);
  if (attempt.status !== 'ok') return (store.apply(attempt), null);
  const gesture = `dup-${++gestures}`;
  freezePositions(store, gesture, attempt.change.label);
  const r = duplicate(store.project.peek(), refOf(store, screenId), store.ids);
  if (r.status !== 'ok') return (store.apply(r), null);
  const copyId = String(r.change.label.params['id']);
  store.apply(r, gesture);
  const original = store.participant.peek()?.screens.find((s) => s.id === screenId);
  if (original?.map) store.apply(update(store.project.peek(), refOf(store, copyId), { map: { x: original.map.x + 24, y: original.map.y + 24 } }), gesture, r.change.label);
  store.select({ kind: 'screen', screenId: copyId });
  return copyId;
}

function toNodes(model: MapModel, selected: string | null, handlers: Pick<ScreenNode['data'], 'onKey' | 'onFocus'>): FlowNode[] {
  return model.nodes.map((n) =>
    n.kind === 'any'
      ? { id: n.id, type: 'any', position: { x: n.x, y: n.y }, data: {}, draggable: false, selectable: false, focusable: false }
      : { id: n.id, type: 'screen', position: { x: n.x, y: n.y }, data: { ...n.data!, ...handlers }, selected: n.id === selected, focusable: false },
  );
}

function toEdges(model: MapModel): Edge[] {
  return model.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    focusable: false,
    selectable: false,
    className: e.conditional ? 'sim-map-edge sim-map-edge-if' : 'sim-map-edge',
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 10,
  }));
}

const editable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function MapView({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const rf = useReactFlow<FlowNode, Edge>();
  const zoom = useStore(zoomOf);
  const project = store.project.value;
  const scene = store.scene.value;
  const participant = store.participant.value;
  const selection = store.selection.value;
  const selectedId = selection?.kind === 'screen' ? selection.screenId : null;
  const device = project.devices.find((d) => d.id === participant?.deviceId);
  const model = useMemo(() => (participant ? mapModel(project, scene, participant, t) : null), [project, scene, participant]);
  const base = useMemo(() => (device ? stillBase(project, scene.id, device.id, ctx.packFor(device.profile.systemId), ctx.files) : null), [project, scene.id, device?.id]);
  const wrap = useRef<HTMLDivElement>(null);
  const burst = useRef<{ id: string; gesture: string; at: number } | null>(null);
  const pending = useRef<string | null>(null);

  const onKey = (e: KeyboardEvent, id: string) => {
    const step = e.shiftKey ? 10 : 1;
    const d = e.key === 'ArrowLeft' ? [-step, 0] : e.key === 'ArrowRight' ? [step, 0] : e.key === 'ArrowUp' ? [0, -step] : e.key === 'ArrowDown' ? [0, step] : null;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    // From the project, not from React Flow: a press can come before the last one is drawn.
    const p = store.participant.peek();
    const at = p ? mapPositions(p, STEP_X)[id] : undefined;
    if (!p || !at) return;
    const now = performance.now();
    const b = burst.current;
    const gesture = b && b.id === id && now - b.at < KEY_BURST_MS ? b.gesture : `keys-${++gestures}`;
    burst.current = { id, gesture, at: now };
    moveScreen(store, p, id, { x: at.x + d[0]!, y: at.y + d[1]! }, gesture);
  };
  const onFocus = (id: string) => {
    if (store.selection.peek()?.kind !== 'screen' || (store.selection.peek() as { screenId: string }).screenId !== id) store.select({ kind: 'screen', screenId: id });
  };
  const handlers = useRef({ onKey, onFocus });
  handlers.current.onKey = onKey;
  handlers.current.onFocus = onFocus;
  const stable = useMemo(() => ({ onKey: (e: KeyboardEvent, id: string) => handlers.current.onKey(e, id), onFocus: (id: string) => handlers.current.onFocus(id) }), []);

  const [nodes, setNodes] = useState<FlowNode[]>(() => (model ? toNodes(model, selectedId, stable) : []));
  // New node objects keep what React Flow measured: without it a node is drawn hidden until it changes size.
  useEffect(
    () =>
      setNodes((prev) => {
        if (!model) return [];
        const measured = new Map(prev.map((n) => [n.id, n.measured]));
        return toNodes(model, selectedId, stable).map((n) => {
          const m = measured.get(n.id);
          return m ? ({ ...n, measured: m } as FlowNode) : n;
        });
      }),
    [model, selectedId],
  );
  const edges = useMemo(() => (model ? toEdges(model) : []), [model]);

  // A new screen (N, "+ Pantalla", Ctrl+D) is brought into view and gets the focus once it is drawn:
  // only what is in view is drawn, and a screen out of view cannot take the focus.
  const centered = useRef<string | null>(null);
  const focusPending = (): boolean => {
    const id = pending.current;
    const el = id ? wrap.current?.querySelector<HTMLElement>(`[data-screen-node="${CSS.escape(id)}"]`) : null;
    // React Flow keeps a node hidden until it has measured it; a hidden node cannot take the focus.
    if (!el || !el.checkVisibility({ visibilityProperty: true })) return false;
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) return false;
    pending.current = null;
    centered.current = null;
    return true;
  };
  useEffect(() => {
    const id = pending.current;
    if (!id || focusPending()) return;
    // React Flow draws the new node in its own render, after this one: try again for a few frames.
    let frames = 0;
    let r = requestAnimationFrame(function retry() {
      if (!focusPending() && pending.current === id && ++frames < 60) r = requestAnimationFrame(retry);
    });
    const at = model?.nodes.find((n) => n.id === id);
    const box = wrap.current?.getBoundingClientRect();
    const v = rf.getViewport();
    const inView = at && box && at.x * v.zoom + v.x >= 0 && (at.x + NODE_W) * v.zoom + v.x <= box.width && at.y * v.zoom + v.y >= 0 && at.y * v.zoom + v.y <= box.height;
    if (at && !inView && centered.current !== id) {
      centered.current = id;
      // Panning does not draw this component again: try the focus once the view has moved.
      void rf.setCenter(at.x + NODE_W / 2, at.y + 100, { zoom: Math.max(rf.getZoom(), DETAIL_ZOOM), duration: 150 });
    }
    return () => cancelAnimationFrame(r);
  });

  // React Flow measures nothing while the panel is hidden or has no size: fit once it shows, on a device
  // change and, until the view is moved by hand, whenever the panel changes size.
  const shown = ctx.visible.value.has('map');
  const moved = useRef(false);
  useEffect(() => {
    moved.current = false;
    if (!shown) return;
    const r = requestAnimationFrame(() => void rf.fitView(FIT));
    return () => cancelAnimationFrame(r);
  }, [shown, participant?.deviceId]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let r = 0;
    const ro = new ResizeObserver(() => {
      if (moved.current || el.clientWidth === 0 || el.clientHeight === 0) return;
      cancelAnimationFrame(r);
      r = requestAnimationFrame(() => void rf.fitView(FIT));
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(r);
    };
  }, [participant !== null]);

  if (!participant || !model) return <p class="sim-empty">{t.noDevices}</p>;

  const onNodesChange = (changes: NodeChange<FlowNode>[]) => {
    // Selection belongs to the store; React Flow only keeps positions while dragging.
    const kept = changes.filter((c) => c.type !== 'select' && c.type !== 'remove');
    if (kept.length) setNodes((ns) => applyNodeChanges(kept, ns));
  };
  const add = () => {
    const id = addScreen(store);
    if (id) pending.current = id;
  };
  const dup = () => {
    if (!selectedId) return;
    const id = duplicateScreen(store, selectedId);
    if (id) pending.current = id;
  };
  const onPanelKey = (e: KeyboardEvent) => {
    if (editable(e.target) || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey && k === 'd') {
      e.preventDefault();
      dup();
    } else if (!e.ctrlKey && k === 'n') {
      e.preventDefault();
      add();
    } else if (!e.ctrlKey && k === 'f') {
      e.preventDefault();
      void rf.fitView({ ...FIT, duration: 200 });
    }
  };
  const links = model.edges.length;
  const screens = participant.screens.length;
  return (
    <section
      ref={wrap}
      class="sim-map"
      aria-label={t.mapOf(device?.name ?? '')}
      onKeyDown={onPanelKey}
      // Once the view is touched by hand, a change of size (a phone's address bar going away) no longer refits it.
      onPointerDownCapture={(e) => {
        if ((e.target as Element).closest('.react-flow')) moved.current = true;
      }}
      onWheelCapture={() => (moved.current = true)}
    >
      <p id="sim-map-keys" class="sim-visually-hidden">
        {t.mapKeys}
      </p>
      <StillContext.Provider value={base}>
        <ReactFlow<FlowNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStop={(_, node) => {
            if (node.type === 'screen') moveScreen(store, store.participant.peek()!, node.id, node.position);
          }}
          onNodeClick={(_, node) => node.type === 'screen' && store.select({ kind: 'screen', screenId: node.id })}
          onPaneClick={() => store.select(null)}
          nodesConnectable={false}
          nodeDragThreshold={4}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          disableKeyboardA11y
          onlyRenderVisibleElements={nodes.length > VISIBLE_ONLY_FROM}
          minZoom={0.1}
          maxZoom={2}
          colorMode="dark"
          proOptions={{ hideAttribution: true }}
          fitView
          fitViewOptions={FIT}
        >
          <MiniMap pannable zoomable ariaLabel={t.minimap} nodeColor={(n) => (n.id === ANY_NODE ? 'transparent' : '#3a3f49')} maskColor="rgba(16,18,22,0.7)" />
        </ReactFlow>
      </StillContext.Provider>
      <div class="sim-map-bar">
        <button type="button" class="sim-button" onClick={add}>
          {t.addScreen}
        </button>
        <span class="sim-map-counts" role="status">
          {t.mapCounts(screens, links)}
        </span>
        <span class="sim-spacer" />
        <button type="button" class="sim-button" aria-label={t.zoomOut} onClick={() => void rf.zoomOut({ duration: 150 })}>
          −
        </button>
        <span class="sim-map-zoom" aria-live="off">
          {Math.round(zoom * 100)} %
        </span>
        <button type="button" class="sim-button" aria-label={t.zoomIn} onClick={() => void rf.zoomIn({ duration: 150 })}>
          +
        </button>
        <button type="button" class="sim-button" onClick={() => void rf.fitView({ ...FIT, duration: 200 })}>
          {t.fitView}
        </button>
      </div>
    </section>
  );
}
