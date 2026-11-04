import { chromium } from 'playwright-core';
import { save } from './lib.mjs';

const MODES = {
  default: ['--mute-audio'],
  gpu: ['--mute-audio', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu-rasterization'],
};
const out = {};
for (const [mode, args] of Object.entries(MODES)) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args });
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto('chrome://gpu');
    await page.waitForTimeout(3000);
    const text = await page.evaluate(() => {
      const acc = [];
      (function walk(n) {
        if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) acc.push(t); }
        if (n.shadowRoot) walk(n.shadowRoot);
        for (const c of n.childNodes) walk(c);
      })(document.documentElement);
      return acc.join('\n');
    });
    const lines = text.split('\n');
    const pick = (re) => lines.filter((l) => re.test(l)).slice(0, 14);
    out[mode] = {
      features: pick(/^(Canvas|Direct Rendering|Compositing|Multiple Raster|OpenGL|Rasterization|Skia|Video Decode|Video Encode|WebGL|WebGL2|WebGPU|Vulkan|ANGLE)\b.*:|Software only|Hardware accelerated|Disabled|Enabled/),
      renderer: pick(/GL_RENDERER|ANGLE \(|SwiftShader|Intel|NVIDIA|AMD/),
    };
    console.log(mode, JSON.stringify(out[mode], null, 1));
  } finally {
    await browser.close();
  }
}
save('gpu.json', out);
