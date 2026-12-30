// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the actor runtime on the built-in example, in Chrome and
// Firefox, silent. Needs the dev server (pnpm --dir packages/app dev).
//   node packages/app/e2e/actor.e2e.mjs [chrome|firefox ...]
// FIREFOX_PATH overrides the Firefox executable (Playwright's own build).
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';

function firefoxPath() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return dir ? join(root, dir, 'firefox', 'firefox.exe') : undefined;
}

const BROWSERS = {
  chrome: () => chromium.launch({ channel: 'chrome', args: ['--mute-audio'] }),
  firefox: () => firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } }),
};

const screenId = (page) => page.evaluate(() => globalThis.simHost.state.screen.id);
const waitScreen = (page, id) => page.waitForFunction((id) => globalThis.simHost?.state.screen.id === id && document.querySelector(`[data-screen="${id}"]`) !== null, id, { timeout: 8000 });

/** The composer's text reaches this length (the drawing follows the input within a frame). */
async function composerLength(page, n) {
  try {
    await page.waitForFunction((n) => document.querySelector('[data-composer]')?.textContent?.length === n, n, { timeout: 3000 });
  } catch {
    const s = await page.evaluate(() => ({ text: document.querySelector('[data-composer]')?.textContent, focus: globalThis.simHost.state.focus, typed: globalThis.simHost.state.screenStates }));
    assert.fail(`composer should have ${n} letters: ${JSON.stringify(s)}`);
  }
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  // The close watchers the page makes, so the test can ask one to close as Android's Back gesture does.
  await page.addInitScript(() => {
    const W = globalThis.CloseWatcher;
    if (!W) return;
    globalThis.simWatchers = [];
    globalThis.CloseWatcher = class extends W {
      constructor(...a) {
        super(...a);
        globalThis.simWatchers.push(this);
      }
    };
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    await page.goto(`${BASE}?example=marta&actor&mute`);
    // Slate first (0.5 s), then the first screen of the take.
    await waitScreen(page, 's-call');
    // The call is the pack's component, placed by the author and filled from the flow.
    await page.getByRole('group', { name: /Marta, Llamada entrante/ }).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-role="call"] img')?.naturalWidth > 0, null, { timeout: 5000 });
    step('slate, then the call screen with the call component and its photo');

    // Accessible controls: the button has its label as name.
    const accept = page.getByRole('button', { name: 'Aceptar' });
    await accept.click();
    await waitScreen(page, 's-chat');
    step('tap on Aceptar goes to the chat');

    // Marta's message arrives 1 s after entering (with 0.5 s of "typing…"); only then is there a reply to type.
    await page.getByRole('log').getByText(/D.nde est.s/).waitFor({ timeout: 5000 });
    // Focus the conversation: the emulated keyboard appears; typing follows the script.
    await page.locator('[data-composer]').click();
    await page.locator('[data-system="keyboard"]').waitFor();
    await page.keyboard.press('x');
    await page.keyboard.press('y');
    await page.locator('[data-key="1:0"]').click();
    await composerLength(page, 3);
    await page.getByRole('button', { name: 'borrar' }).click(); // the keys are buttons with names
    await composerLength(page, 2);
    step('scripted typing from the hardware and the emulated keyboard, delete');

    // With an input method on, Chrome gives a press as "Process" (keyCode 229): still one step of the script.
    if (name === 'chrome') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'KeyK', windowsVirtualKeyCode: 229 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', code: 'KeyK', windowsVirtualKeyCode: 229 });
      await composerLength(page, 3);
      await page.keyboard.press('Backspace');
      await composerLength(page, 2);
      step('a press through an IME is one step of the script');
    }

    // System Back stays in the page and goes back in the flow.
    await page.evaluate(() => history.back());
    await waitScreen(page, 's-call');
    assert.ok(page.url().startsWith(BASE));
    step('Back goes to the previous screen, the page stays');

    // Coming back to a screen finds it as it was left: the typed text, the messages and the scroll.
    const left = await page.evaluate(() => JSON.stringify(globalThis.simHost.state.screenStates['s-chat']));
    await page.getByRole('button', { name: 'Aceptar' }).click();
    await waitScreen(page, 's-chat');
    await composerLength(page, 2);
    assert.equal(await page.getByRole('log').getByText(/D.nde est.s/).count(), 1, 'the message is there once, not again');
    const back = JSON.parse(await page.evaluate(() => JSON.stringify(globalThis.simHost.state.screenStates['s-chat'])));
    const was = JSON.parse(left);
    assert.deepEqual(back.typed, was.typed);
    assert.deepEqual(back.scroll, was.scroll);
    assert.equal(back.conversations['e-conv']?.revealed ?? null, was.conversations['e-conv']?.revealed ?? null);
    await page.evaluate(() => history.back());
    await waitScreen(page, 's-call');
    step('returning to the chat keeps the typed text, the messages and the scroll');

    // A phone's close request (Android's Back gesture) goes back in the flow too; Esc stays the flow's key.
    if (await page.evaluate(() => 'CloseWatcher' in globalThis)) {
      // The last tap on Aceptar was at the same spot: past the double-tap window (300 ms), or this is a double tap.
      await page.waitForTimeout(400);
      await page.getByRole('button', { name: 'Aceptar' }).click();
      await waitScreen(page, 's-chat');
      await page.evaluate(() => globalThis.simWatchers.at(-1).requestClose());
      await waitScreen(page, 's-call');
      assert.ok(page.url().startsWith(BASE));
      step('a close request (CloseWatcher) goes to the previous screen, the page stays');
    }

    // Hidden gesture: hold the top-right corner for 2 s.
    // Full screen may have changed the window (Firefox headless goes to 1366x768): find the device's corner.
    const box = await page.locator('[data-device]').boundingBox();
    await page.evaluate(() => {
      const h = globalThis.simHost;
      const original = h.input.bind(h);
      globalThis.simSent = [];
      h.input = (b) => (globalThis.simSent.push(`${b.type}:${b.gesture ?? ''}`), original(b));
    });
    await page.mouse.move(box.x + box.width - 8, box.y + 8);
    await page.mouse.down();
    await page.waitForTimeout(2300);
    await page.mouse.up();
    const menu = page.getByRole('dialog');
    await menu.waitFor();
    assert.ok(!(await page.evaluate(() => globalThis.simSent)).includes('pointer:longPress'), 'holding the corner sends no longPress');
    // While the menu is open, touches do not reach the flow.
    const before = await screenId(page);
    await page.getByRole('button', { name: /Reiniciar toma|Restart take/ }).click();
    await menu.waitFor({ state: 'detached' });
    await page.waitForFunction(() => globalThis.simHost.state.started && globalThis.simHost.state.history.length === 0, null, { timeout: 8000 });
    step(`hidden gesture opens the menu; restart take (from ${before})`);

    // Undefined tap on the screen background gives the flash (this device's setting).
    const b2 = await page.locator('[data-device]').boundingBox();
    await page.mouse.click(b2.x + b2.width * 0.15, b2.y + b2.height * 0.7);
    await page.waitForFunction(() => globalThis.simHost.flash.value !== null, null, { timeout: 3000 });
    // The flash fades out in 300 ms.
    await page.waitForFunction(() => ![...document.querySelectorAll('[aria-hidden="true"]')].some((e) => e.style.borderRadius === '50%'), null, { timeout: 2000 });
    step('undefined tap answers with the flash, which fades');

    // The central's Reiniciar after a navigation to the start screen: that transition is not drawn again,
    // which left the screen invisible until the clock passed it (2026-12-30). In the same run and in another.
    const core = `/@fs/${fileURLToPath(new URL('../../core/src/index.ts', import.meta.url)).replaceAll('\\', '/')}`;
    for (const next of [0, 1]) {
      const shown = await page.evaluate(
        async ([core, next]) => {
          const { seek, rebaseState } = await import(core);
          const h = globalThis.simHost;
          const at = (us, run) => h.replace({ ...rebaseState(seek(h.ctx, h.state.takeId, us).state, h.centralNow()), run });
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          at(5_000_000, h.state.run);
          h.input({ type: 'clock', command: { kind: 'start', atCentralUs: h.centralNow() } });
          const from = h.state.screen.id;
          h.input({ type: 'command', commandId: 'cmd-hangup' });
          await wait(600);
          const to = h.transition.value?.to;
          at(0, h.state.run + next);
          await wait(200);
          const css = [...document.querySelectorAll('[data-screen]')].map((e) => [e.dataset.screen, e.style.opacity, e.style.transform]);
          h.input({ type: 'clock', command: { kind: 'start', atCentralUs: h.centralNow() } });
          return { from, to, css };
        },
        [core, next],
      );
      assert.deepEqual(shown, { from: 's-call', to: 's-lock', css: [['s-lock', '', '']] });
    }
    step('back to 00:00 after a navigation: the start screen in sight, with no transition');

    // The log cannot be written: told once, nothing fails, and it is written the next time.
    const failed = await page.evaluate(async () => {
      const h = globalThis.simHost;
      const original = h.ports.storage.appendLog;
      const wrote = [];
      const told = () => h.notices.value.filter((n) => n.code === 'logNotSaved').length;
      h.ports.storage.appendLog = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
      h.input({ type: 'pointerMove', x: 11, y: 22 });
      await h.save();
      await h.save();
      const once = told();
      h.ports.storage.appendLog = async (...a) => void wrote.push(a[4]);
      await h.save();
      h.ports.storage.appendLog = original;
      return { once, after: told(), wrote: wrote.some((t) => t.includes('"x":11')) };
    });
    assert.deepEqual(failed, { once: 1, after: 1, wrote: true });
    step('a log that cannot be written is told once and written later');

    assert.deepEqual(errors, [], 'no page errors');
    console.log(`${name}: phone ok`);
  } finally {
    await browser.close();
  }
  await runPc(name);
}

/** The shape's point inside the cursor's icon, in 16 units (the runtime's CURSOR_HOT). */
const HOT = { arrow: [3, 3], hand: [6, 2], textCursor: [8, 8], wait: [8, 8] };

/**
 * The cursor drawn is the pack's (its icon part with the slot `cursor`), its
 * shape's hot spot sits on the mouse within a pixel and a half; returns the
 * shape's drawing, to compare between states.
 */
async function packCursor(page, mouse) {
  const c = await page.evaluate(() => {
    const box = document.querySelector('[data-cursor-pack]');
    const svg = box?.querySelector('[data-part] svg');
    const r = svg?.closest('[data-part]').getBoundingClientRect();
    return box && svg ? { icon: box.dataset.cursor, svg: svg.outerHTML, left: r.left, top: r.top, width: r.width, height: r.height } : null;
  });
  assert.ok(c, "the pack's cursor is drawn, not the runtime's own");
  const [hx, hy] = HOT[c.icon];
  const x = c.left + (hx / 16) * c.width;
  const y = c.top + (hy / 16) * c.height;
  assert.ok(Math.abs(x - mouse.x) <= 1.5 && Math.abs(y - mouse.y) <= 1.5, `${c.icon} hot spot ${x},${y} on the mouse ${mouse.x},${mouse.y}`);
  return c.svg;
}

/** The example's laptop: mouse, hover, drawn cursor, keys held for the hidden gesture. */
async function runPc(name) {
  const browser = await BROWSERS[name]();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name} pc: ${label}`);
  try {
    await page.goto(`${BASE}?example=marta&actor&device=dev-laptop&mute`);
    await waitScreen(page, 's-desk');
    const at = async (x, y) => {
      const b = await page.locator('[data-device]').boundingBox();
      return { x: b.x + (x / 1920) * b.width, y: b.y + (y / 1080) * b.height };
    };
    // e-send is at 800,500 (200 x 60) in the laptop's 1920 x 1080.
    let p = await at(900, 530);
    await page.mouse.move(p.x - 200, p.y - 200);
    await page.mouse.move(p.x, p.y, { steps: 4 });
    await page.waitForFunction(() => globalThis.simHost.state.hover === 'e-send', null, { timeout: 3000 });
    await page.locator('[data-cursor="hand"]').waitFor();
    const hand = await packCursor(page, p);
    step('hover over Enviar, drawn cursor is the hand');

    const sent = await page.evaluate(() => globalThis.simHost.state.messageSeq);
    await page.mouse.click(p.x, p.y);
    await page.waitForFunction((n) => globalThis.simHost.state.messageSeq > n, sent, { timeout: 3000 });
    step('click on Enviar sends the message');

    p = await at(300, 300);
    await page.mouse.move(p.x, p.y);
    await page.locator('[data-cursor="arrow"]').waitFor();
    const arrow = await packCursor(page, p);
    assert.notEqual(arrow, hand, "the pack's cursor part changes shape off the button");
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.mouse.wheel(0, 120);
    step('arrow cursor off the button, right click and wheel');

    await page.keyboard.down('Control');
    await page.keyboard.down('Alt');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2300);
    await page.getByRole('dialog').waitFor({ timeout: 2000 });
    await page.keyboard.up('Shift');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Control');
    await page.getByRole('button', { name: /Volver|Back/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    step('Ctrl+Alt+Shift held 2 s opens the menu');

    assert.deepEqual(errors, [], 'no page errors');
    console.log(`${name}: pc ok`);
  } finally {
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
let failed = false;
for (const n of names) {
  try {
    await run(n);
  } catch (e) {
    failed = true;
    console.error(`${n}: FAILED\n`, e);
  }
}
process.exit(failed ? 1 : 0);
