// The ESM entry of dockview-core 8.6.1 ships without its CSS; the UMD build carries it.
import * as dv from 'dockview-core/dist/dockview-core.min.js';
const { createDockview, themeAbyss } = dv.createDockview ? dv : dv.default;
import { h, render } from 'preact';
import { useEffect, useState } from 'preact/hooks';

const params = new URLSearchParams(location.search);
const RENDERER = params.get('renderer') || 'always';
const VIDEO = '/results/codecs/out-vp8.webm';

// Everything the test reads to decide whether a panel was rebuilt.
const stats = { inits: {}, disposes: {}, mounts: {}, videoLoads: 0, frameLoads: 0 };
window.__stats = stats;
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

function Counter({ id }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    bump(stats.mounts, id);
    const t = setInterval(() => setN((x) => x + 1), 100);
    return () => clearInterval(t);
  }, []);
  return h('div', { class: 'counter', style: 'font:24px monospace;padding:8px;color:#e6e8ec' }, 'n=' + n);
}

function makePanel(id, name) {
  const element = document.createElement('div');
  element.style.cssText = 'width:100%;height:100%;overflow:hidden;background:#171a1f;color:#e6e8ec;font:13px sans-serif';
  return {
    element,
    init() {
      bump(stats.inits, id);
      if (name === 'counter') {
        render(h(Counter, { id }), element);
      } else if (name === 'video') {
        const v = document.createElement('video');
        v.src = VIDEO;
        v.muted = true;
        v.loop = true;
        v.autoplay = true;
        v.playsInline = true;
        v.style.cssText = 'width:100%;height:100%;object-fit:contain';
        window.__video = v;
        v.addEventListener('loadstart', () => { stats.videoLoads += 1; });
        element.append(v);
        v.play().catch(() => {});
      } else if (name === 'frame') {
        const f = document.createElement('iframe');
        f.style.cssText = 'width:100%;height:100%;border:0';
        window.__frame = f;
        f.addEventListener('load', () => { stats.frameLoads += 1; });
        f.srcdoc = '<body style="margin:0;font:20px monospace;color:#e6e8ec;background:#1a2233"><div id="t"></div>'
          + '<script>window.__t0=performance.timeOrigin;setInterval(function(){document.getElementById("t").textContent=Math.round(performance.now())},100)<\/script>';
        element.append(f);
      }
    },
    dispose() {
      bump(stats.disposes, id);
      if (name === 'counter') render(null, element);
    },
  };
}

const api = createDockview(document.getElementById('app'), {
  theme: themeAbyss,
  defaultRenderer: RENDERER,
  ...(params.get('dnd') ? { dndStrategy: params.get('dnd') } : {}),
  popoutUrl: '/pages/popout.html',
  createComponent: ({ id, name }) => makePanel(id, name),
});

api.addPanel({ id: 'c1', component: 'counter', title: 'Contador' });
api.addPanel({ id: 'v1', component: 'video', title: 'Video', position: { referencePanel: 'c1' } });
api.addPanel({ id: 'f1', component: 'frame', title: 'Frame', position: { referencePanel: 'c1', direction: 'right' } });
api.addPanel({ id: 'c2', component: 'counter', title: 'Contador2', position: { referencePanel: 'f1', direction: 'below' } });
api.getPanel('c1').api.setActive();

window.__api = api;
window.__renderer = RENDERER;
window.__ready = true;
