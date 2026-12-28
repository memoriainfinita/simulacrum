// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the rehearsal clock, the timeline and the takes (boards J and
// AE), in Chrome and Firefox, silent. Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/timeline.e2e.mjs [chrome|firefox ...]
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
    let c = await clock(page);
    assert.equal(c.running, false, 'previews wait at 00:00');
    assert.equal(c.nowUs, 0);
    assert.equal(await page.locator('.sim-tl-clock').first().textContent().then((x) => x.includes('00:00')), true);
    step('previews paused at 00:00 until Iniciar');

    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 3_500_000, null, { timeout: 8000 });
    c = await clock(page);
    assert.equal(c.running, true);
    assert.equal(c.run, 1, 'Iniciar from 00:00 records attempt 1');
    assert.equal(await phoneScreen(page), 's-call', 'the call rings at 3 s');
    await expectText(bar, 'Se guarda como intento');
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    c = await clock(page);
    assert.equal(c.running, false);
    step('Iniciar records an attempt; the flow plays in the previews');

    const jump = page.getByRole('textbox', { name: 'Saltar a' });
    await jump.fill('00:25');
    await jump.press('Enter');
    await page.waitForFunction(() => Math.abs(globalThis.simEditor.ctx.rehearsal.sceneNow() - 25_000_000) < 200_000, null, { timeout: 5000 });
    c = await clock(page);
    assert.equal(c.run, null, 'a jump does not record');
    assert.equal(await phoneScreen(page), 's-lock', 'at 25 s the call is over');
    step('Saltar a 00:25 seeks every preview');

    const before = await sceneTimeRules(page);
    await bar.getByRole('button', { name: '+ Señal', exact: true }).click();
    let after = await sceneTimeRules(page);
    assert.equal(after.length, before.length + 1);
    const added = after.find((r) => !before.some((b) => b.id === r.id));
    assert.equal(added.atUs, 25_000_000, 'the signal lands at the playhead');
    const cue = page.getByRole('button', { name: /^Señal 00:25/ }).first();
    await cue.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    after = await sceneTimeRules(page);
    assert.equal(after.find((r) => r.id === added.id).atUs, 26_100_000, 'arrows nudge 0.1 s and 1 s');
    await page.getByRole('button', { name: /^Señal 00:26/ }).first().click();
    assert.equal(await page.evaluate((id) => globalThis.simEditor.store.selection.value?.ruleId, added.id), added.id, 'a cue selects its rule');
    step('+ Señal at the playhead, nudged with the arrows, selected');

    // Tomas, from the Paneles menu.
    await page.getByRole('button', { name: 'Paneles', exact: true }).click();
    await page.getByLabel('Tomas', { exact: true }).click();
    await page.keyboard.press('Escape');
    const takes = page.locator('.sim-takes');
    await takes.waitFor();
    // Its first place is under the Inspector: the clock and the attempts are seen together.
    assert.equal(await bar.isVisible(), true, 'the timeline stays in sight');
    const below = await page.evaluate(() => {
      const box = (id) => globalThis.simEditor.dock.value.api.getPanel(id).group.element.getBoundingClientRect();
      const a = box('inspector');
      const b = box('takes');
      return Math.abs(a.left - b.left) < 4 && b.top >= a.bottom - 4;
    });
    assert.equal(below, true, 'Tomas under the Inspector');
    const attempt = takes.locator('.sim-attempt', { hasText: 'Intento 1' });
    await attempt.waitFor({ timeout: 5000 });
    await expectText(attempt, 'Editor');
    // The rule added after it changed the flow.
    await expectText(attempt, 'El flujo cambió');
    step('the attempt is listed, marked Editor, with the flow warning');

    await attempt.getByRole('button', { name: 'Reproducir', exact: true }).click();
    // The logs are read first: until then the clock is still the paused one at 00:25.
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.replaying.value !== null, null, { timeout: 5000 });
    // The attempt ends with the Parar pressed above, a little after 3.5 s: the replay stops there too.
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 3_200_000, null, { timeout: 8000 });
    assert.equal(await phoneScreen(page), 's-call');
    await page.waitForFunction(() => !globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 8000 });
    c = await clock(page);
    assert.equal(c.replaying, true);
    assert.ok(c.nowUs > 3_500_000 && c.nowUs < 6_000_000, `stopped where the attempt did: ${c.nowUs}`);
    step('Reproducir plays the attempt back, up to its Parar');

    const rows = takes.locator('.sim-takes-row');
    const count = await rows.count();
    await takes.getByRole('button', { name: '+ Toma', exact: true }).click();
    assert.equal(await rows.count(), count + 1);
    assert.equal(await rows.last().getAttribute('aria-pressed'), 'true', 'the new take is the active one');
    assert.equal(await page.locator('.sim-tl-take').evaluate((s) => s.selectedOptions[0].textContent), 'Toma');
    await expectText(takes, 'Sin intentos');
    await takes.getByLabel('Duración prevista').fill('00:10');
    await takes.getByLabel('Duración prevista').press('Enter');
    await expectText(page.locator('.sim-tl-clock').first(), '00:10');
    step('+ Toma becomes active, with its planned length on the clock');

    await takes.getByLabel('Móvil de Ana', { exact: true }).selectOption({ label: 'Chat' });
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() === 0);
    assert.equal(await phoneScreen(page), 's-chat', 'the take starts on its screen');
    step('the take starts from its initial state');

    // An attempt closed by Reiniciar, with no Parar of its own: its log ends with one all the same.
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 1_500_000, null, { timeout: 8000 });
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    const closed = takes.locator('.sim-attempt', { hasText: 'Intento 1' });
    await closed.waitFor({ timeout: 5000 });
    await closed.getByRole('button', { name: 'Reproducir', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.replaying.value !== null, null, { timeout: 5000 });
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 1_000_000, null, { timeout: 8000 });
    await page.waitForFunction(() => !globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 8000 });
    c = await clock(page);
    assert.ok(c.nowUs > 1_500_000 && c.nowUs < 4_000_000, `the replay stops where Reiniciar closed it: ${c.nowUs}`);
    step('an attempt closed by Reiniciar replays up to that instant');

    await takes.getByRole('button', { name: 'Eliminar', exact: true }).click();
    assert.equal(await rows.count(), count);
    await page.keyboard.press('Control+z');
    assert.equal(await rows.count(), count + 1, 'undo brings it back');
    step('Eliminar sends the take to the trash; undo restores it');

    // Board AL: K plays and stops the clock, G goes to Saltar a, with the focus in the panel (2026-12-23).
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).focus();
    await page.keyboard.press('k');
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 3000 });
    await page.keyboard.press('k');
    await page.waitForFunction(() => !globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 3000 });
    await page.keyboard.press('g');
    await page.waitForFunction(() => document.activeElement?.classList.contains('sim-tl-jump'), null, { timeout: 2000 });
    // In the field, the letters are typed, not taken as shortcuts.
    await page.keyboard.press('k');
    assert.equal(await page.getByRole('textbox', { name: 'Saltar a' }).inputValue(), 'k');
    assert.equal(await clock(page).then((x) => x.running), false);
    await page.getByRole('textbox', { name: 'Saltar a' }).fill('');
    step('K plays and stops the clock, G goes to Saltar a');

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
