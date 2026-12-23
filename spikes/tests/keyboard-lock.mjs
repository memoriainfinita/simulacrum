// SPDX-License-Identifier: GPL-3.0-or-later
// Keyboard Lock in a real full-screen Chrome window (not headless): the PC actor
// enters full screen and locks the keyboard on a click; then real system
// keystrokes (keybd_event, only while that window is in front) check what
// reaches the flow and that holding Esc still leaves full screen.
// Needs the dev server. Run from packages/app (for playwright-core):
//   node ../../spikes/tests/keyboard-lock.mjs
// The PC must be left alone while it runs.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const VK = { esc: '1B', alt: '12', tab: '09', ctrl: '11', shift: '10', w: '57', t: '54', n: '4E', l: '4C', f4: '73', win: '5B', a: '41' };

function keySender(title) {
  const ps = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'keyboard-lock.ps1'), '-Title', title], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
  const read = async () => {
    const { value, done } = await lines.next();
    if (done) throw new Error('keyboard-lock.ps1 closed');
    return value.trim();
  };
  return {
    ready: read(),
    send: (cmd) => (ps.stdin.write(cmd + '\n'), read()),
    close: () => (ps.stdin.end(), ps.kill()),
  };
}

const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--mute-audio', '--start-maximized'] });
const results = { chrome: browser.version(), steps: [] };
let keys;
try {
  const context = await browser.newContext({ viewport: null });
  await context.addInitScript(() => {
    globalThis.__keys = [];
    addEventListener('keydown', (e) => globalThis.__keys.push(`${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.metaKey ? 'Meta+' : ''}${e.key}`), { capture: true });
  });
  const page = await context.newPage();
  await page.goto(`${BASE}?actor&device=dev-laptop&mute`);
  await page.waitForSelector('[data-device]');
  const title = await page.title();
  keys = keySender(title);
  if ((await keys.ready) !== 'ready') throw new Error('key sender not ready');
  if ((await keys.send('activate')) !== 'ok') throw new Error('the test window is not in front');
  const box = await page.locator('[data-device]').boundingBox();
  await page.mouse.click(box.x + 40, box.y + box.height - 40);
  await page.waitForFunction(() => globalThis.simServices.status.value.keyboardLock !== undefined && document.fullscreenElement !== null, null, { timeout: 5000 });
  await page.waitForTimeout(1500); // Chrome's "hold Esc to exit" bubble
  const status = await page.evaluate(() => ({ ...globalThis.simServices.status.value, fullscreen: document.fullscreenElement !== null }));
  results.locked = status;
  console.log('after the click:', JSON.stringify(status));

  const pages = () => context.pages().length;
  async function step(name, cmd) {
    const front = await keys.send('front');
    if (front !== 'ok') throw new Error(`before "${name}": another window is in front; stopped`);
    await page.evaluate(() => (globalThis.__keys = []));
    const before = pages();
    const sent = await keys.send(cmd);
    await page.waitForTimeout(700);
    const s = {
      name,
      sent,
      reached: page.isClosed() ? null : await page.evaluate(() => globalThis.__keys),
      fullscreen: page.isClosed() ? null : await page.evaluate(() => document.fullscreenElement !== null),
      stillFront: await keys.send('front'),
      newPages: pages() - before,
    };
    results.steps.push(s);
    console.log(`${name.padEnd(12)} reached=${JSON.stringify(s.reached)} fullscreen=${s.fullscreen} front=${s.stillFront} newPages=${s.newPages}`);
    if (s.stillFront !== 'ok') throw new Error(`after "${name}": the window lost the front; stopped`);
  }
  await step('a', `keys ${VK.a}`);
  await step('esc-tap', `keys ${VK.esc}`);
  await step('ctrl+l', `keys ${VK.ctrl}+${VK.l}`);
  await step('ctrl+t', `keys ${VK.ctrl}+${VK.t}`);
  await step('ctrl+n', `keys ${VK.ctrl}+${VK.n}`);
  await step('ctrl+w', `keys ${VK.ctrl}+${VK.w}`);
  await step('alt+tab', `keys ${VK.alt}+${VK.tab}`);
  // The Windows key reaches the flow, but Windows opens Start all the same (2026-12-23): left out.
  await step('alt+f4', `keys ${VK.alt}+${VK.f4}`);
  await step('esc-hold', `hold ${VK.esc} 2500`);
} catch (e) {
  results.error = String(e);
  console.error(e);
} finally {
  keys?.close();
  await browser.close();
}
const out = join(import.meta.dirname, '..', 'results', 'keyboard-lock');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'chrome.json'), JSON.stringify({ date: new Date().toISOString(), ...results }, null, 1));
