// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of touches and keys on the editor's previews (design of
// 2026-12-23), in Chrome and Firefox, silent. Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/previewInput.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const EDITOR = `${BASE}?example=marta&editor&mute`;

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

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && globalThis.simEditor.previews.size > 0, null, { timeout: 10000 });
const clock = (page) =>
  page.evaluate(() => {
    const r = globalThis.simEditor.ctx.rehearsal;
    return { running: r.clock.value.running, nowUs: r.sceneNow(), run: r.attempt.value?.run ?? null, replaying: r.replaying.value !== null };
  });
// The device with the lock screen (the phone of the example) and its screen now.
const phoneScreen = (page) =>
  page.evaluate(() => {
    const { store, previews } = globalThis.simEditor;
    const p = store.scene.value.participants.find((x) => x.screens.some((s) => s.id === 's-lock'));
    return previews.get(p.deviceId).state.screen.id;
  });
const sceneTimeRules = (page) =>
  page.evaluate(() => {
    const { store } = globalThis.simEditor;
    const p = store.scene.value.participants.find((x) => x.screens.some((s) => s.id === 's-lock'));
    return p.rules.filter((r) => r.event.type === 'sceneTime').map((r) => ({ id: r.id, atUs: r.event.atUs }));
  });

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  const bar = page.locator('.sim-tl-bar');
  try {
    await page.goto(EDITOR);
    await ready(page);
    const phoneId = await page.evaluate(() => globalThis.simEditor.store.scene.value.participants.find((x) => x.screens.some((s) => s.id === 's-lock')).deviceId);
    const tile = page.locator(`[data-preview="${phoneId}"]`);
    const screen = tile.locator('.sim-preview-screen');
    await screen.waitFor();
    assert.equal(await screen.getAttribute('data-takes-input'), null, 'no input at 00:00 before Iniciar');
    assert.ok((await screen.getAttribute('title'))?.includes('Iniciar'), 'the preview says why');
    assert.equal(await tile.getByRole('button', { name: 'Atrás', exact: true }).isDisabled(), true);
    await screen.click();
    assert.equal(await phoneScreen(page), 's-lock', 'a touch at 00:00 does nothing');
    step('at 00:00 before Iniciar the previews take nothing');

    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await page.waitForFunction((id) => globalThis.simEditor.previews.get(id).state.screen.id === 's-call', phoneId, { timeout: 15000 });
    assert.notEqual(await screen.getAttribute('data-takes-input'), null, 'input once the clock runs');
    await tile.getByText('Aceptar', { exact: true }).click();
    await page.waitForFunction((id) => globalThis.simEditor.previews.get(id).state.screen.id === 's-chat', phoneId, { timeout: 3000 });
    const tapUs = (await clock(page)).nowUs;
    await page.waitForTimeout(800);
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await page.waitForFunction((id) => globalThis.simEditor.previews.get(id).state.screen.id !== 's-chat', phoneId, { timeout: 3000 });
    step('a tap on the preview answers the call, during attempt 1');

    await page.getByRole('button', { name: 'Paneles', exact: true }).click();
    await page.getByLabel('Tomas', { exact: true }).click();
    await page.keyboard.press('Escape');
    const attempt = page.locator('.sim-takes .sim-attempt', { hasText: 'Intento 1' });
    await attempt.waitFor({ timeout: 5000 });
    await attempt.getByRole('button', { name: 'Reproducir', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.replaying.value !== null, null, { timeout: 5000 });
    assert.equal(await screen.getAttribute('data-takes-input'), null, 'no input while an attempt plays back');
    await page.waitForFunction((id) => globalThis.simEditor.previews.get(id).state.screen.id === 's-chat', phoneId, { timeout: 15000 });
    const replayUs = (await clock(page)).nowUs;
    assert.ok(Math.abs(replayUs - tapUs) < 1_000_000, `the replay answers where the tap did: ${replayUs} vs ${tapUs}`);
    step('Reproducir plays the tap back');

    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.replaying.value === null && globalThis.simEditor.ctx.rehearsal.atStart.value, null, { timeout: 5000 });
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    const before = await sceneTimeRules(page);
    await bar.getByRole('button', { name: '+ Señal', exact: true }).click();
    assert.equal((await sceneTimeRules(page)).length, before.length + 1);
    await screen.click({ position: { x: 4, y: 4 } });
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('sim-preview-screen')), true, 'pressing a preview gives it the keyboard');
    await page.keyboard.press('Control+z');
    assert.equal((await sceneTimeRules(page)).length, before.length + 1, 'Ctrl+Z on a focused preview is the flow\'s, not the editor\'s undo');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('sim-preview-screen')), false, 'Tab leaves the preview');
    await page.keyboard.press('Control+z');
    assert.equal((await sceneTimeRules(page)).length, before.length, 'out of it, Ctrl+Z undoes again');
    step('keys go to the focused preview; Tab leaves it');

    await page.evaluate((id) => {
      const h = globalThis.simEditor.previews.get(id);
      const real = h.input.bind(h);
      globalThis.__sent = [];
      h.input = (body) => (globalThis.__sent.push(body.type), real(body));
    }, phoneId);
    await tile.getByRole('button', { name: 'Atrás', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => globalThis.__sent), ['back'], 'Atrás sends the system Back');
    step('Atrás above the phone is its Back');

    assert.deepEqual(errors, []);
    step('no errors');
  } finally {
    await browser.close();
  }
}

async function expectText(locator, text) {
  await locator.filter({ hasText: text }).first().waitFor({ timeout: 5000 });
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
let failed = false;
for (const name of names) {
  console.log(name);
  try {
    await run(name);
  } catch (e) {
    failed = true;
    console.error(`  ${name}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
