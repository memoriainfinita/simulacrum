// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of block 14, Rodaje, in Chrome and Firefox, silent: the slate
// in the scene inspector, the Tracking panel, the operator's live orders on
// the previews (kept across a rebuild after an edit), "Mostrar claqueta", an
// output window that joins without a QR (AI) and a calibration asked from the
// central and saved into the project (AK). Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/shoot.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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

const tab = (page, name) => page.locator('.dv-tab', { hasText: name }).first();
const shoot = (page, id) => page.evaluate((id) => globalThis.simEditor.ctx.rehearsal.hosts.value.get(id)?.shoot.value ?? null, id);

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  const watch = (p, who) => {
    p.on('pageerror', (e) => errors.push(`${who}: ${e}`));
    p.on('console', (m) => isError(m) && errors.push(`${who}: ${m.text()}`));
  };
  watch(page, 'central');
  const step = (label) => console.log(`  ${name}: ${label}`);
  const ed = (fn, arg) => page.evaluate(fn, arg);
  try {
    await page.goto(`${BASE}?example=marta&editor&mute`);
    await page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 20000 });

    // Slate (AP): on, in the corner, at 30 %; one step each.
    const sceneId = await ed(() => globalThis.simEditor.store.scene.value.id);
    await ed((sceneId) => globalThis.simEditor.store.select({ kind: 'scene', sceneId }), sceneId);
    await tab(page, 'Inspector').click();
    const slateFields = page.locator('[data-slate-fields]');
    await slateFields.getByLabel('Mostrar antes de arrancar el reloj').check();
    await slateFields.getByLabel('Esquina').check();
    const size = slateFields.getByLabel('Tamaño en esquina (%)');
    await size.fill('10');
    await size.press('Tab');
    await page.waitForFunction(() => globalThis.simEditor.store.scene.value.slate?.size === 0.15, null, { timeout: 3000 });
    await size.fill('30');
    await size.press('Tab');
    await page.waitForFunction(() => globalThis.simEditor.store.scene.value.slate?.size === 0.3, null, { timeout: 3000 });
    const slate = await ed(() => globalThis.simEditor.store.scene.value.slate);
    assert.equal(slate.enabled, true);
    assert.equal(slate.layout, 'corner');
    step('slate: on, in the corner, the size kept at 15 % at least');

    // The scene active, the operator layout: Operador with Tracking beside it.
    await page.locator('.sim-scene-button').click();
    await page.locator(`.sim-active-row[data-scene="${sceneId}"]`).getByRole('button', { name: 'Activar' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Activar igualmente' }).click({ timeout: 2000 }).catch(() => {});
    await page.locator(`.sim-active-row[data-scene="${sceneId}"][data-active]`).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Operador' }).check();
    await page.keyboard.press('Escape');

    // Tracking panel (K): added to the phone, on, with its preview.
    await tab(page, 'Tracking').click();
    const panel = page.locator('.sim-tracking');
    await panel.getByRole('button', { name: 'Añadir modo tracking' }).click();
    await panel.getByLabel('Modo tracking').check();
    const tracking = await ed(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-phone').tracking);
    assert.equal(tracking.enabled, true);
    assert.equal(tracking.fit, 'cover');
    assert.equal(await panel.locator('.sim-tracking-preview [data-tracking]').count(), 1, 'the panel shows it');
    step('tracking: added and on, with its preview in the panel');

    // Operator (K, AS): live temperature and tracking on the phone's preview.
    await tab(page, 'Operador').click();
    await page.locator('.sim-op-row[data-device="dev-phone"]').click();
    const detail = page.locator('[data-detail="dev-phone"]');
    const range = detail.locator('.sim-op-image input[type=range]');
    await range.focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.hosts.value.get('dev-phone')?.shoot.value.colorTemperatureK === 6200, null, { timeout: 3000 });
    assert.equal(await detail.locator('[data-kelvin]').textContent(), '6200 K');
    await detail.getByLabel('Modo tracking').check();
    const preview = page.locator('.sim-preview[data-preview="dev-phone"]');
    await preview.locator('[data-shoot] [data-tracking]').waitFor({ timeout: 3000 });
    assert.equal(await preview.locator('[data-shoot-temperature]').count(), 1);
    assert.equal(await page.locator('.sim-preview[data-preview="dev-laptop"] [data-shoot]').count(), 0, 'the other device is untouched');
    step('operator: temperature by keyboard and tracking on, on the phone only');

    // An edit rebuilds the previews: the live orders stay.
    const hostsBefore = await page.evaluateHandle(() => globalThis.simEditor.ctx.rehearsal.hosts.value);
    await tab(page, 'Tracking').click();
    await panel.locator('input[type=color]').fill('#101010');
    await page.waitForFunction((h) => globalThis.simEditor.ctx.rehearsal.hosts.value !== h && globalThis.simEditor.ctx.rehearsal.hosts.value.has('dev-phone'), hostsBefore, { timeout: 8000 });
    const after = await shoot(page, 'dev-phone');
    assert.equal(after.colorTemperatureK, 6200);
    assert.equal(after.tracking, true);
    await tab(page, 'Operador').click();
    step('the live orders outlast the previews rebuilt after an edit');

    // Mostrar claqueta (AP): once, then the tracking again.
    await detail.getByRole('button', { name: 'Mostrar claqueta' }).click();
    await preview.locator('[data-slate]').waitFor({ timeout: 3000 });
    assert.equal(await preview.locator('[data-shoot] [data-tracking]').count(), 0, 'tracking waits for the slate');
    await preview.locator('[data-slate]').waitFor({ state: 'detached', timeout: 5000 });
    await preview.locator('[data-shoot] [data-tracking]').waitFor({ timeout: 3000 });
    step('Mostrar claqueta: the slate once, tracking hidden meanwhile');

    // Output window (AI): it joins as actor without a QR.
    await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await page.locator('.sim-project-menu').getByRole('button', { name: 'Emparejar dispositivos…' }).click();
    const pair = page.getByRole('dialog', { name: 'Emparejar dispositivos' });
    await pair.locator('[data-output-window]').waitFor({ timeout: 10000 });
    const [win] = await Promise.all([page.waitForEvent('popup', { timeout: 10000 }), pair.locator('[data-output-window]').click()]);
    watch(win, 'window');
    const u = new URL(win.url());
    assert.equal(u.searchParams.get('as'), 'actor');
    assert.ok(u.searchParams.has('local'));
    assert.match(u.searchParams.get('win') ?? '', /^[0-9a-f]{6}$/);
    await win.getByText('¿Qué dispositivo eres?').first().waitFor({ timeout: 20000 });
    assert.equal(await win.evaluate(() => sessionStorage.getItem('simulacrum-window')), u.searchParams.get('win'), 'the window keeps its part of the id');
    await pair.getByRole('button', { name: 'Cerrar' }).click();
    step('output window: joined as actor without a QR, with an id of its own');

    // Calibration (AK) asked from the central, saved into the project.
    await win.getByText('Portátil de Marta').click();
    await win.getByRole('button', { name: 'Siguiente' }).click();
    await win.locator('[data-check="calibration"]').waitFor({ timeout: 8000 });
    const laptop = page.locator('.sim-op-row[data-device="dev-laptop"]');
    await laptop.filter({ hasText: 'Conectado' }).waitFor({ timeout: 8000 });
    await laptop.click();
    await page.locator('[data-detail="dev-laptop"]').getByRole('button', { name: 'Calibrar' }).click();
    const dlg = win.locator('.sim-calibration');
    await dlg.waitFor({ timeout: 8000 });
    await dlg.locator('[data-measure]').click();
    await dlg.locator('[data-frames]').waitFor({ timeout: 15000 });
    for (let i = 0; i < 3; i++) await dlg.getByRole('button', { name: 'Siguiente' }).click();
    await dlg.locator('[data-save-profile]').click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-laptop').calibration !== undefined, null, { timeout: 8000 });
    const cal = await ed(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-laptop').calibration);
    assert.equal(cal.screen.type, 'pc');
    assert.ok(cal.screen.refreshHz > 20, `a refresh rate measured: ${cal.screen.refreshHz}`);
    assert.ok(cal.frames.total > 0);
    assert.equal(await dlg.locator('[data-saved="project"]').count(), 1);
    step('calibration: asked from the central, measured and saved into the project');

    assert.deepEqual(errors, [], 'no page errors');
    console.log(`${name}: shoot ok`);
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
