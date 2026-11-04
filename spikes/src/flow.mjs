import { h, render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { ReactFlow, Background, Controls, Handle, Position, addEdge, applyNodeChanges, applyEdgeChanges } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

function Screen({ id, data }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setN((x) => x + 1), 100);
    return () => clearInterval(i);
  }, []);
  return h('div', { class: 'screen', 'data-id': id },
    h(Handle, { type: 'target', position: Position.Left }),
    h('div', { class: 'thumb', 'data-thumb': id, style: { background: `hsl(${(n * 12) % 360} 60% 40%)` } }, `${data.label} ${n}`),
    h(Handle, { type: 'source', position: Position.Right }),
  );
}

const nodeTypes = { screen: Screen };
const initialNodes = [
  { id: 'a', type: 'screen', position: { x: 0, y: 0 }, data: { label: 'Bloqueo' } },
  { id: 'b', type: 'screen', position: { x: 260, y: 40 }, data: { label: 'Mensajes' } },
  { id: 'c', type: 'screen', position: { x: 520, y: 0 }, data: { label: 'Llamada' } },
];
const initialEdges = [
  { id: 'a-b', source: 'a', target: 'b' },
  { id: 'b-c', source: 'b', target: 'c' },
];

function App() {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  window.__flow = { nodes, edges };
  useEffect(() => { window.__ready = true; }, []);
  return h('div', { style: { width: '100vw', height: '100vh' } },
    h(ReactFlow, {
      nodes, edges, nodeTypes, fitView: true,
      onNodesChange: (c) => setNodes((ns) => applyNodeChanges(c, ns)),
      onEdgesChange: (c) => setEdges((es) => applyEdgeChanges(c, es)),
      onConnect: (p) => setEdges((es) => addEdge(p, es)),
    },
      h(Background),
      h(Controls),
    ),
  );
}

render(h(App), document.getElementById('root'));
