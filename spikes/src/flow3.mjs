import { h, render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { ReactFlow, Background, MiniMap, Handle, Position, useStore, applyNodeChanges, applyEdgeChanges } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

const q = new URLSearchParams(location.search);
const N = Number(q.get('n') || 300);
const LOD = q.get('lod') === '1';
const MINI = q.get('mini') === '1';
const LOD_ZOOM = Number(q.get('lodzoom') || 0.45);
const VIS = q.get('vis') === '1';

function Screen({ data }) {
  const far = useStore((s) => LOD && s.transform[2] < LOD_ZOOM);
  if (far) return h('div', { class: 'screen far' }, h(Handle, { type: 'target', position: Position.Left }), h('div', { class: 'farbox' }), h(Handle, { type: 'source', position: Position.Right }));
  return h('div', { class: 'screen' },
    h(Handle, { type: 'target', position: Position.Left }),
    h('div', { class: 'thumb' }, h('div', { class: 'spin anim' }), h('div', { class: 'lbl' }, data.label)),
    h(Handle, { type: 'source', position: Position.Right }),
  );
}
function Event({ data }) {
  const far = useStore((s) => LOD && s.transform[2] < LOD_ZOOM);
  if (far) return h('div', { class: 'event far' }, h(Handle, { type: 'target', position: Position.Left }), h('div', { class: 'farbox ev' }), h(Handle, { type: 'source', position: Position.Right }));
  return h('div', { class: 'event' },
    h(Handle, { type: 'target', position: Position.Left }),
    h('div', { class: 'ehead' }, 'evento'),
    h('div', { class: 'ebody' }, data.label, h('br'), h('span', { class: 'et' }, data.when)),
    h(Handle, { type: 'source', position: Position.Right, id: 'ok' }),
    h(Handle, { type: 'source', position: Position.Bottom, id: 'timeout' }),
  );
}
const nodeTypes = { screen: Screen, event: Event };

const cols = Math.ceil(Math.sqrt(N));
const initialNodes = Array.from({ length: N }, (_, i) => ({
  id: 'n' + i,
  type: i % 5 === 4 ? 'event' : 'screen',
  position: { x: (i % cols) * 170, y: Math.floor(i / cols) * 150 },
  data: i % 5 === 4 ? { label: 'llamada ' + i, when: 'a los ' + (i % 90) + ' s' } : { label: 'pantalla ' + i },
}));
const initialEdges = [];
for (let i = 0; i < N - 1; i++) { if ((i + 1) % cols !== 0) initialEdges.push({ id: `e${i}`, source: 'n' + i, target: 'n' + (i + 1) }); }
for (let i = 0; i + cols < N; i += 7) initialEdges.push({ id: `v${i}`, source: 'n' + i, target: 'n' + (i + cols) });

let rec = null;
window.__startFrames = () => {
  const iv = [];
  let last = null;
  rec = { iv, run: true };
  (function f(ts) { if (!rec.run) return; if (last !== null) iv.push(ts - last); last = ts; requestAnimationFrame(f); })(performance.now());
  requestAnimationFrame((ts) => { last = ts; });
};
window.__stopFrames = () => {
  rec.run = false;
  const s = rec.iv.slice().sort((a, b) => a - b);
  const m = rec.iv.reduce((a, b) => a + b, 0) / rec.iv.length;
  return { n: rec.iv.length, mean: +m.toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1), fps: +(1000 / m).toFixed(1) };
};
window.__gpu = () => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl');
  if (!gl) return 'sin webgl';
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'sin info';
};

// Automatic run for devices where scripted wheel/drag is not available (phone): drives the viewport from code
const AUTO = q.get('auto') === '1';
const RUN = q.get('run') || 'x';
const stats = (iv) => {
  const s = iv.slice().sort((a, b) => a - b);
  const m = iv.reduce((a, b) => a + b, 0) / iv.length;
  return { n: iv.length, mean: +m.toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1), fps: +(1000 / m).toFixed(1) };
};
function phase(ms, step) {
  return new Promise((resolve) => {
    const iv = [];
    let last = null;
    let t0 = null;
    (function f(ts) {
      if (t0 === null) t0 = ts;
      if (last !== null) iv.push(ts - last);
      last = ts;
      const p = (ts - t0) / ms;
      if (p >= 1) { resolve(stats(iv)); return; }
      if (step) step(p);
      requestAnimationFrame(f);
    })(performance.now());
    requestAnimationFrame(() => {});
  });
}
async function runAuto(rf) {
  const r = { run: RUN, ua: navigator.userAgent, dpr: devicePixelRatio, w: innerWidth, h: innerHeight, N, LOD, MINI, VIS };
  try {
    const cx = innerWidth / 2, cy = innerHeight / 2;
    const vp0 = rf.getViewport();
    r.zoomStart = vp0.zoom;
    r.domNodes = document.querySelectorAll('.react-flow__node').length;
    r.farStart = document.querySelectorAll('.far').length;
    r.idle = await phase(2000, null);
    const zoomAbout = (v, z) => ({ zoom: z, x: cx - (cx - v.x) * (z / v.zoom), y: cy - (cy - v.y) * (z / v.zoom) });
    const lerpLog = (a, b, p) => a * Math.pow(b / a, p);
    r.zoomIn = await phase(1500, (p) => rf.setViewport(zoomAbout(vp0, lerpLog(vp0.zoom, 2, p))));
    const vp1 = rf.getViewport();
    r.zoomAfterIn = vp1.zoom;
    r.farAfterIn = document.querySelectorAll('.far').length;
    r.pan = await phase(2000, (p) => rf.setViewport({ zoom: vp1.zoom, x: vp1.x - 1500 * p, y: vp1.y - 750 * p }));
    const vp2 = rf.getViewport();
    r.zoomOut = await phase(2000, (p) => rf.setViewport(zoomAbout(vp2, lerpLog(vp2.zoom, 0.02, p))));
    r.zoomAfterOut = rf.getViewport().zoom;
    r.farAfterOut = document.querySelectorAll('.far').length;
  } catch (e) { r.error = String(e).slice(0, 200); }
  try { await fetch('/result?name=phone-flow4-' + RUN, { method: 'POST', body: JSON.stringify(r) }); } catch {}
  document.title = 'done ' + RUN;
}

function App() {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  useEffect(() => { window.__ready = true; window.__info = { N, LOD, MINI, VIS, edges: initialEdges.length }; }, []);
  return h('div', { style: { width: '100vw', height: '100vh' } },
    h(ReactFlow, {
      nodes, edges, nodeTypes, fitView: true, minZoom: 0.02, onlyRenderVisibleElements: VIS,
      onInit: (inst) => { window.__rf = inst; if (AUTO) setTimeout(() => runAuto(inst), 2500); },
      onNodesChange: (c) => setNodes((ns) => applyNodeChanges(c, ns)),
      onEdgesChange: (c) => setEdges((es) => applyEdgeChanges(c, es)),
    }, h(Background), MINI ? h(MiniMap, { pannable: true, zoomable: true }) : null),
  );
}
render(h(App), document.getElementById('root'));
