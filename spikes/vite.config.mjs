import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: r('.'),
  base: './',
  resolve: {
    alias: [
      { find: 'react-dom/test-utils', replacement: 'preact/test-utils' },
      { find: 'react-dom', replacement: 'preact/compat' },
      { find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
      { find: 'react', replacement: 'preact/compat' },
    ],
    dedupe: ['preact'],
  },
  build: {
    outDir: 'dist-flow',
    emptyOutDir: true,
    rollupOptions: { input: { flow: r('pages/flow.html'), flow2: r('pages/flow2.html'), flow3: r('pages/flow3.html'), dock: r('pages/dock.html') } },
  },
});
