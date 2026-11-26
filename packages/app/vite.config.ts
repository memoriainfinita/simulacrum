// SPDX-License-Identifier: GPL-3.0-or-later
import { defineConfig } from 'vitest/config';
import { serviceWorker } from './build/sw-plugin.ts';

export default defineConfig({
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  resolve: { dedupe: ['preact'] },
  plugins: [serviceWorker()],
  // 127.0.0.1, not localhost: adb reverse (the phone through the cable) connects over IPv4.
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
  test: { include: ['test/**/*.test.ts'] },
});
