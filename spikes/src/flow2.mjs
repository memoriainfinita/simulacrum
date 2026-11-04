import { h, render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { ReactFlow, Background, Handle, Position, applyNodeChanges, applyEdgeChanges } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

const q = new URLSearchParams(location.search);
const N = Number(q.get('n') || 100);
const LIVE = q.get('live') || 'css'; // none | css | js
const VIS = q.get('vis') === '1';

function Screen({ data }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (LIVE !== 'js') return;
    const i = setInterval(() => setN((x) => x + 1), 100);
    return () => clearInterval(i);
  }, []);
  const style = LIVE === 'js' ? { transform: `rotate(${(n * 18) % 360}deg)` } : {};
  return h('div', { class: 'screen' },
    h(Handle, { type: 'target', position: Position.Left }),
    h('div', { class: 'thumb' }, h('div', { class: 'spin' + (LIVE === 'css' ? ' anim' : ''), style }), h('div', { class: 'lbl' }, data.label)),
    h(Handle, { type: 'source', position: Position.Right }),
  );
}
const nodeTypes = { screen: Screen };

const cols = Math.ceil(Math.sqrt(N));
const initialNodes = Array.from({ length: N }, (_, i) => ({ id: 'n' + i, type: 'screen', position: { x: (i % cols) * 170, y: Math.floor(i / cols) * 150 }, data: { label: 'pantalla ' + i } }));
const initialEdges = [];
for (let i = 0; i < N - 1; i++) { if ((i + 1) % cols !== 0) initialEdges.push({ id: `e${i}`, source: 'n' + i, target: 'n' + (i + 1) }); }
for (let i = 0; i + cols < N; i += 7) initialEdges.push({ id: `v${i}`, source: 'n' + i, target: 'n' + (i + cols) });

// frame meter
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
  return { n: rec.iv.length, mean: +m.toFixed(1), median: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1), over33: rec.iv.filter((x) => x > 33.4).length, fps: +(1000 / m).toFixed(1) };
};

function App() {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  useEffect(() => { window.__ready = true; window.__info = { N, LIVE, VIS, edges: initialEdges.length }; }, []);
  return h('div', { style: { width: '100vw', height: '100vh' } },
    h(ReactFlow, {
      nodes, edges, nodeTypes, fitView: true, onlyRenderVisibleElements: VIS, minZoom: 0.05,
      onNodesChange: (c) => setNodes((ns) => applyNodeChanges(c, ns)),
      onEdgesChange: (c) => setEdges((es) => applyEdgeChanges(c, es)),
    }, h(Background)),
  );
}
render(h(App), document.getElementById('root'));
