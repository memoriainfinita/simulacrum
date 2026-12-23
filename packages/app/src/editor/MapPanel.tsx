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
import { connectScreens, create, duplicate, mapPositions, moveToTrash, removeAction, uniqueName, update, type EditLabel, type Participant, type RuleEvent } from '@simulacrum/core';
import { matches } from '../system/shortcuts.ts';
import { theme } from '../settings.ts';
import { t } from '../i18n.ts';
import { ANY_NODE, mapModel, NODE_W, positionsToSave, STEP_X, type MapEdgeModel, type MapModel, type ScreenNodeData } from './mapModel.ts';
import type { EditorContext } from './panels.tsx';
import { NewRuleFlow, ruleContext } from './RuleInspector.tsx';
import { findRule, type Place } from './ruleModel.ts';
import type { EditorStore, Selection } from './store.ts';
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

type NodeHandlers = {
  onKey(e: KeyboardEvent, id: string): void;
  onFocus(id: string): void;
  /** A tap on the handle without dragging: the destination comes with the next tap. */
  onHandleTap(id: string): void;
  onBadge(ruleId: string): void;
  /** A press let go where it started, while connecting: the destination. */
  onTarget(id: string): void;
};
type ScreenNode = Node<ScreenNodeData & NodeHandlers & { connecting: boolean; linking: boolean; selectedRule: string | null }, 'screen'>;
type AnyNode = Node<Record<string, never>, 'any'>;
type FlowNode = ScreenNode | AnyNode;

const detailed = (s: ReactFlowState) => s.transform[2] >= DETAIL_ZOOM;
const zoomOf = (s: ReactFlowState) => s.transform[2];

function ScreenNodeView({ id, data, selected }: NodeProps<ScreenNode>) {
  const detail = useStore(detailed);
  const pressAt = useRef<{ x: number; y: number } | null>(null);
  const onHandle = useRef(false);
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
      // A press on the handle, or any focus while connecting, does not select the screen:
      // on a phone that would open the Inspector's sheet over the map.
      onFocus={() => {
        if (!onHandle.current && !data.linking) data.onFocus(id);
      }}
      // React Flow sends no node click for a finger's tap; the page's click does come, and comes last:
      // opening the list on it, rather than on lifting the finger, keeps that click off the list.
      onPointerDownCapture={(e) => {
        onHandle.current = (e.target as Element).closest('.sim-map-handle') !== null;
        pressAt.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const p = pressAt.current;
        pressAt.current = null;
        if (data.linking && p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8 && !(e.target as Element).closest('.sim-map-handle')) data.onTarget(id);
      }}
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
        // By pointer only: the same rules are in the screen's Inspector, which the keyboard reaches.
        <ul class="sim-map-badges" aria-hidden="true">
          {data.badges.map((b) => (
            <li
              key={b.ruleId}
              class="nodrag"
              data-rule-badge={b.ruleId}
              data-selected={data.selectedRule === b.ruleId || undefined}
              onClick={(e) => {
                e.stopPropagation();
                data.onBadge(b.ruleId);
              }}
            >
              {b.text}
            </li>
          ))}
        </ul>
      )}
      <Handle
        type="source"
        position={Position.Right}
        className="sim-map-handle"
        data-connecting={data.connecting || undefined}
        title={t.connectHandle}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          data.onHandleTap(id);
        }}
      />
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

function toNodes(model: MapModel, selected: string | null, handlers: NodeHandlers, connectingFrom: string | null, selectedRule: string | null): FlowNode[] {
  return model.nodes.map((n) =>
    n.kind === 'any'
      ? { id: n.id, type: 'any', position: { x: n.x, y: n.y }, data: {}, draggable: false, selectable: false, focusable: false, connectable: false }
      : { id: n.id, type: 'screen', position: { x: n.x, y: n.y }, data: { ...n.data!, ...handlers, connecting: n.id === connectingFrom, linking: connectingFrom !== null, selectedRule }, selected: n.id === selected, focusable: false },
  );
}

const samePath = (a: readonly unknown[] | undefined, b: readonly unknown[]): boolean => a !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);

function toEdges(model: MapModel, selection: Selection): Edge<MapEdgeModel>[] {
  const rule = selection?.kind === 'rule' ? selection : null;
  return model.edges.map((e) => {
    const classes = ['sim-map-edge'];
    if (e.conditional) classes.push('sim-map-edge-if');
    if (rule?.ruleId === e.ruleId) classes.push(samePath(rule.actionPath, e.actionPath) ? 'sim-map-edge-picked' : 'sim-map-edge-rule');
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      data: e,
      focusable: false,
      selectable: false,
      className: classes.join(' '),
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 10,
    };
  });
}

/** The screen under a point, for a drag let go on a node's body rather than on its handle. */
function screenAt(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-screen-node]');
  return el?.dataset['screenNode'] ?? null;
}

const editable = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function MapView({ ctx }: { ctx: EditorContext }) {
  const { store } = ctx;
  const rf = useReactFlow<FlowNode, Edge>();
  const zoom = useStore(zoomOf);
  // The zoom is said when the buttons change it, once the move ends; not on the wheel or a pinch (2026-12-23).
  const [zoomSaid, setZoomSaid] = useState('');
  const sayZoom = (move: Promise<unknown>) => void move.then(() => setZoomSaid(`${Math.round(rf.getZoom() * 100)} %`));
  const project = store.project.value;
  const scene = store.scene.value;
  const participant = store.participant.value;
  const selection = store.selection.value;
  const selectedId = selection?.kind === 'screen' ? selection.screenId : null;
  const device = project.devices.find((d) => d.id === participant?.deviceId);
  const model = useMemo(() => (participant ? mapModel(project, scene, participant, t) : null), [project, scene, participant]);
  const base = useMemo(() => (device ? stillBase(project, scene.id, device.id, ctx.packFor(device.profile.systemId, device.type), ctx.files) : null), [project, scene.id, device?.id]);
  const wrap = useRef<HTMLDivElement>(null);
  const burst = useRef<{ id: string; gesture: string; at: number } | null>(null);
  const pending = useRef<string | null>(null);
  // Connecting two screens (board AU): from a handle tapped or C pressed, until the destination; then the event.
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<{ from: string; to: string } | null>(null);
  const selectedRule = selection?.kind === 'rule' ? selection.ruleId : null;

  const finishConnect = (from: string, to: string) => {
    setConnectFrom(null);
    if (from === to || from === ANY_NODE || to === ANY_NODE) return;
    setChoosing({ from, to });
  };
  const connect = (event: RuleEvent, place: Place, c: { from: string; to: string }) => {
    setChoosing(null);
    const ruleId = store.ids.next();
    const from = { sceneId: store.scene.peek().id, deviceId: store.deviceId.peek(), screenId: c.from, ...(place.elementId !== undefined ? { elementId: place.elementId } : {}) };
    if (store.apply(connectScreens(store.project.peek(), from, c.to, event, ruleId))) store.select({ kind: 'rule', ruleId, actionPath: [0] });
    // The map keeps the focus, so Supr reaches the new arrow (a node taking it would select its screen).
    wrap.current?.focus({ preventScroll: true });
  };

  const onKey = (e: KeyboardEvent, id: string) => {
    const from = connectFromRef.current;
    if (matches(e, 'connect') && !from) {
      e.preventDefault();
      e.stopPropagation();
      setConnectFrom(id);
      return;
    }
    if (from && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      finishConnect(from, id);
      return;
    }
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
  const onHandleTap = (id: string) => (connectFromRef.current === id ? setConnectFrom(null) : setConnectFrom(id));
  const onBadge = (ruleId: string) => store.select({ kind: 'rule', ruleId });
  const onTarget = (id: string) => {
    const from = connectFromRef.current;
    if (from) finishConnect(from, id);
  };
  const connectFromRef = useRef(connectFrom);
  connectFromRef.current = connectFrom;
  const handlers = useRef<NodeHandlers>({ onKey, onFocus, onHandleTap, onBadge, onTarget });
  handlers.current = { onKey, onFocus, onHandleTap, onBadge, onTarget };
  const stable = useMemo<NodeHandlers>(
    () => ({
      onKey: (e, id) => handlers.current.onKey(e, id),
      onFocus: (id) => handlers.current.onFocus(id),
      onHandleTap: (id) => handlers.current.onHandleTap(id),
      onBadge: (ruleId) => handlers.current.onBadge(ruleId),
      onTarget: (id) => handlers.current.onTarget(id),
    }),
    [],
  );

  const [nodes, setNodes] = useState<FlowNode[]>(() => (model ? toNodes(model, selectedId, stable, connectFrom, selectedRule) : []));
  // New node objects keep what React Flow measured: without it a node is drawn hidden until it changes size.
  useEffect(
    () =>
      setNodes((prev) => {
        if (!model) return [];
        const measured = new Map(prev.map((n) => [n.id, n.measured]));
        return toNodes(model, selectedId, stable, connectFrom, selectedRule).map((n) => {
          const m = measured.get(n.id);
          return m ? ({ ...n, measured: m } as FlowNode) : n;
        });
      }),
    [model, selectedId, connectFrom, selectedRule],
  );
  const edges = useMemo(() => (model ? toEdges(model, selection) : []), [model, selection]);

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
  const rc = ruleContext(store);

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
  /** Supr on an arrow takes its "Ir a pantalla" out; the rule goes too if that was all of it (one step). */
  const removeArrow = () => {
    const s = store.selection.peek();
    if (s?.kind !== 'rule' || !s.actionPath) return;
    const found = findRule(store.scene.peek().id, participant, s.ruleId);
    if (!found) return;
    if (!store.apply(removeAction(store.project.peek(), found.ref, s.actionPath))) return;
    const still = findRule(store.scene.peek().id, store.participant.peek()!, s.ruleId);
    store.select(still ? { kind: 'rule', ruleId: s.ruleId } : null);
  };
  const onPanelKey = (e: KeyboardEvent) => {
    if (editable(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === 'escape' && connectFrom) {
      e.preventDefault();
      setConnectFrom(null);
    } else if (k === 'delete' || k === 'backspace') {
      if (selection?.kind === 'rule' && selection.actionPath) {
        e.preventDefault();
        removeArrow();
      }
    } else if (matches(e, 'duplicateScreen')) {
      e.preventDefault();
      dup();
    } else if (matches(e, 'newScreen')) {
      e.preventDefault();
      add();
    } else if (matches(e, 'fitMap')) {
      e.preventDefault();
      void rf.fitView({ ...FIT, duration: 200 });
    }
  };
  const links = model.edges.length;
  const screens = participant.screens.length;
  return (
    <section
      ref={wrap}
      tabIndex={-1}
      class="sim-map"
      aria-label={t.mapOf(device?.name ?? '')}
      // The handles' touch area keeps its size on screen whatever the zoom.
      style={{ '--sim-zoom': String(zoom) }}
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
          onNodeClick={(_, node) => {
            if (node.type !== 'screen') return;
            // While connecting, the node reads the press itself (onTarget).
            if (connectFrom) return;
            else store.select({ kind: 'screen', screenId: node.id });
          }}
          onPaneClick={() => {
            if (connectFrom) setConnectFrom(null);
            else store.select(null);
          }}
          onEdgeClick={(_, edge) => {
            const e = edge.data as MapEdgeModel | undefined;
            if (!e) return;
            store.select({ kind: 'rule', ruleId: e.ruleId, actionPath: e.actionPath });
            // Supr reaches the map's keys from here.
            wrap.current?.focus({ preventScroll: true });
          }}
          onConnectStart={() => setConnectFrom(null)}
          onConnectEnd={(event, state) => {
            const from = state.fromNode?.id;
            if (!from) return;
            const point = 'changedTouches' in event ? event.changedTouches[0] : event;
            const to = state.toNode?.id ?? (point ? screenAt(point.clientX, point.clientY) : null);
            // Let go on its own node: nothing was drawn, the handle was only pressed.
            if (to && to !== from) finishConnect(from, to);
          }}
          isValidConnection={() => false}
          connectOnClick={false}
          connectionRadius={40}
          nodeDragThreshold={4}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          disableKeyboardA11y
          onlyRenderVisibleElements={nodes.length > VISIBLE_ONLY_FROM}
          minZoom={0.1}
          maxZoom={2}
          colorMode={theme.value}
          proOptions={{ hideAttribution: true }}
          fitView
          fitViewOptions={FIT}
        >
          <MiniMap pannable zoomable ariaLabel={t.minimap} nodeColor={(n) => (n.id === ANY_NODE ? 'transparent' : '#3a3f49')} maskColor="rgba(16,18,22,0.7)" />
        </ReactFlow>
      </StillContext.Provider>
      {connectFrom && (
        <div role="status" class="sim-notice sim-map-connecting">
          <span>{t.connecting(participant.screens.find((s) => s.id === connectFrom)?.name ?? '')}</span>
          <button type="button" class="sim-button" onClick={() => setConnectFrom(null)}>
            {t.connectCancel}
          </button>
        </div>
      )}
      {choosing && rc && (
        <NewRuleFlow rc={rc} at={{ screen: participant.screens.find((s) => s.id === choosing.from)! }} onClose={() => setChoosing(null)} onDone={(event, place) => connect(event, place, choosing)} />
      )}
      <div class="sim-map-bar">
        <button type="button" class="sim-button" onClick={add}>
          {t.addScreen}
        </button>
        <span class="sim-map-counts" role="status">
          {t.mapCounts(screens, links)}
        </span>
        <span class="sim-spacer" />
        <button type="button" class="sim-button" aria-label={t.zoomOut} onClick={() => sayZoom(rf.zoomOut({ duration: 150 }))}>
          −
        </button>
        <span class="sim-map-zoom" aria-live="off">
          {Math.round(zoom * 100)} %
        </span>
        <span class="sim-visually-hidden" role="status">
          {zoomSaid}
        </span>
        <button type="button" class="sim-button" aria-label={t.zoomIn} onClick={() => sayZoom(rf.zoomIn({ duration: 150 }))}>
          +
        </button>
        <button type="button" class="sim-button" onClick={() => sayZoom(rf.fitView({ ...FIT, duration: 200 }))}>
          {t.fitView}
        </button>
      </div>
    </section>
  );
}
