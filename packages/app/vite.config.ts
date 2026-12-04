// SPDX-License-Identifier: GPL-3.0-or-later
import { defineConfig } from 'vitest/config';
import { serviceWorker } from './build/sw-plugin.ts';
import { licenses } from './build/licenses-plugin.ts';
import { ffmpegCore } from './build/ffmpeg-plugin.ts';

export default defineConfig({
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  resolve: {
    // React Flow (the map) runs on Preact through preact/compat: no React in the bundle.
    alias: [
      { find: 'react-dom/test-utils', replacement: 'preact/test-utils' },
      { find: 'react-dom', replacement: 'preact/compat' },
      { find: 'react/jsx-runtime', replacement: 'preact/jsx-runtime' },
      { find: 'react', replacement: 'preact/compat' },
    ],
    dedupe: ['preact'],
  },
  plugins: [licenses(), ffmpegCore(), serviceWorker()],
  // ffmpeg.wasm starts its own module worker: left as it is, not pre-bundled.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg'] },
  // 127.0.0.1, not localhost: adb reverse (the phone through the cable) connects over IPv4.
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
  test: { include: ['test/**/*.test.ts'] },
});
