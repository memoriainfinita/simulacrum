// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the editor's dock, in Chrome and Firefox, silent. Needs the
// dev server (pnpm --dir packages/app dev).
//   node packages/app/e2e/editor.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const EDITOR = `${BASE}?editor&mute`;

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

// Groups in reading order (left to right, then top to bottom), each with its panels.
const groups = (page) =>
  page.evaluate(() =>
    globalThis.simEditor.dock.value.api.groups
      .map((g) => ({ r: g.element.getBoundingClientRect(), ids: g.panels.map((p) => p.id) }))
      .sort((a, b) => (Math.abs(a.r.left - b.r.left) > 4 ? a.r.left - b.r.left : a.r.top - b.r.top))
      .map((g) => g.ids),
  );
const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 10000 });
const draws = (page) => page.evaluate(() => [...globalThis.simEditor.previews.values()].map((h) => h.draws));
const tab = (page, name) => page.locator('.dv-tab', { hasText: name }).first();
const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    // The actor does not load the dock.
    await page.goto(`${BASE}?mute`);
    await page.waitForSelector('[data-device]');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('style')].some((s) => s.textContent.includes('.dv-tab'))), false, 'actor without dock styles');
    step('actor page without the dock');

    await page.goto(EDITOR);
    await ready(page);
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    assert.equal(await page.locator('.dv-tab [class*="close"], .dv-default-tab-action').count(), 0, 'no close buttons');
    await page.waitForFunction(() => globalThis.simEditor.previews.size === 2);
    await page.waitForFunction(() => document.querySelectorAll('[data-preview] [data-device]').length === 2);
    step('scene layout, two previews drawn, no close buttons');

    // A hidden preview stops drawing.
    const before = await draws(page);
    await page.waitForTimeout(500);
    const after = await draws(page);
    assert.ok(after.every((n, i) => n > before[i]), 'previews draw while shown');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByLabel('Escenario').uncheck();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const h1 = await draws(page);
    await page.waitForTimeout(600);
    assert.deepEqual(await draws(page), h1, 'hidden: no frame drawn');
    assert.equal(await page.locator('[data-preview] [data-device]').count(), 0, 'hidden: stage unmounted');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByLabel('Escenario').check();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    assert.ok((await draws(page)).every((n, i) => n > h1[i]), 'shown again: drawing');
    step('hiding the stage panel stops its previews; showing it starts them');

    // A device's preview off.
    await page.getByRole('button', { name: 'Paneles' }).click();
    const firstDevice = await page.getByRole('dialog').locator('fieldset').nth(1).locator('label').first();
    await firstDevice.locator('input').uncheck();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => globalThis.simEditor.previews.size === 1);
    await page.getByRole('button', { name: 'Paneles' }).click();
    await firstDevice.locator('input').check();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => globalThis.simEditor.previews.size === 2);
    step('device preview switched off and on');

    // Panels stay alive when moved: the preview hosts are the same objects.
    await page.evaluate(() => (globalThis.__hosts = [...globalThis.simEditor.previews.values()]));

    // One device enlarged, the other in a strip; Escape brings the grid back.
    const tiles = page.locator('[data-preview]');
    const area = async (i) => {
      const b = await tiles.nth(i).boundingBox();
      return b.width * b.height;
    };
    const [a0, b0] = [await area(0), await area(1)];
    assert.ok(Math.abs(a0 - b0) / Math.max(a0, b0) < 0.05, 'grid: tiles of the same size');
    const second = await tiles.nth(1).getAttribute('data-preview');
    await tiles.nth(1).getByRole('button', { name: /^Ampliar / }).click();
    await page.waitForFunction((id) => document.querySelector(`[data-preview="${id}"][data-enlarged]`) !== null, second);
    assert.ok((await area(1)) > (await area(0)) * 4, 'enlarged tile much larger than the strip');
    assert.equal(await tiles.nth(1).getByRole('button', { pressed: true }).count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-enlarged]') === null);
    await page.waitForFunction((id) => document.activeElement?.closest('[data-preview]')?.dataset.preview === id, second, { timeout: 2000 });
    assert.ok(Math.abs((await area(0)) - a0) < 2 && Math.abs((await area(1)) - b0) < 2, 'grid again');
    assert.ok(await page.evaluate(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__hosts[i])), 'previews not rebuilt by enlarging');
    step('one preview enlarged and back to the grid, same hosts');
    // Drag a tab into another group with the mouse.
    const from = await center(tab(page, 'Pantalla'));
    const to = await center(page.locator('.dv-groupview').filter({ hasText: 'Inspector' }).locator('.dv-content-container'));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 12, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 15 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'system'], ['inspector', 'screen']]);
    step('tab dragged into another group');

    // Keyboard: arrows between tabs, F6 between groups, the tab's menu.
    await tab(page, 'Mapa').click();
    await tab(page, 'Mapa').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.activeElement?.dataset.tabPanelId === 'system', null, { timeout: 2000 });
    await page.keyboard.press('F6');
    // To the next group in reading order (top to bottom, then left to right): the timeline.
    await page.waitForFunction(() => document.activeElement?.dataset.tabPanelId === 'timeline', null, { timeout: 2000 });
    await page.keyboard.press('Shift+F6');
    await page.waitForFunction(() => ['map', 'system'].includes(document.activeElement?.dataset.tabPanelId), null, { timeout: 2000 });
    await tab(page, 'Línea de tiempo').focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Opciones de Línea de tiempo' });
    await menu.waitFor();
    await menu.getByRole('menuitem', { name: /Mover junto a Escenario/ }).click();
    assert.deepEqual(await groups(page), [['stage', 'timeline'], ['map', 'system'], ['inspector', 'screen']]);
    await tab(page, 'Línea de tiempo').click({ button: 'right' });
    await menu.waitFor();
    await menu.getByRole('menuitem', { name: 'Mover a un grupo nuevo debajo' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'system'], ['inspector', 'screen']]);
    step('arrows, F6, Shift+F10 and right click menus move panels');

    // A splitter moves with the arrows.
    const sash = page.locator('.dv-sash[aria-orientation="vertical"]').first();
    const x0 = (await sash.boundingBox()).x;
    await sash.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const x1 = (await sash.boundingBox()).x;
    assert.ok(Math.abs(x1 - x0 - 32) <= 2, `splitter moved 32 px (${x0} -> ${x1})`);
    step('splitter moved with the keyboard');
    // Enter, then a double click, put it back where the built-in layout has it.
    await page.keyboard.press('Enter');
    await page.waitForFunction((x) => Math.abs(document.querySelector('.dv-sash[aria-orientation="vertical"]').getBoundingClientRect().x - x) <= 2, x0, { timeout: 2000 });
    assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('dv-sash')), 'focus stays on the splitter');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.ok(Math.abs((await sash.boundingBox()).x - x0 + 64) <= 2, 'moved 64 px with Shift');
    await sash.dblclick();
    await page.waitForFunction((x) => Math.abs(document.querySelector('.dv-sash[aria-orientation="vertical"]').getBoundingClientRect().x - x) <= 2, x0, { timeout: 2000 });
    step('splitter put back with Enter and with a double click');

    assert.ok(await page.evaluate(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__hosts[i])), 'previews not rebuilt by moves');
    step('previews kept through every move');

    // The layout is the user's: it comes back after a reload.
    const saved = await groups(page);
    await page.waitForTimeout(700);
    await page.reload();
    await ready(page);
    assert.deepEqual(await groups(page), saved);
    step('layout kept across a reload');

    // Layouts: another built-in one, a saved one, reset.
    await page.getByRole('button', { name: 'Paneles' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Operador' }).check();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['operator'], ['takes']]);
    await dialog.getByRole('button', { name: 'Guardar disposición actual…' }).click();
    await dialog.getByLabel('Nombre de la disposición').fill('Rodaje');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await dialog.getByRole('radio', { name: 'Escena' }).check();
    assert.deepEqual(await groups(page), saved);
    await dialog.getByRole('button', { name: 'Restablecer' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    await dialog.getByRole('radio', { name: 'Rodaje' }).check();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['operator'], ['takes']]);
    await dialog.getByRole('button', { name: 'Borrar Rodaje' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    await page.keyboard.press('Escape');
    step('built-in, saved, reset and deleted layouts');

    // A layout dockview cannot open: the built-in one, and a notice.
    await page.evaluate(() => {
      const dock = globalThis.simEditor.dock.value;
      const real = dock.api.fromJSON.bind(dock.api);
      let first = true;
      dock.api.fromJSON = (...a) => {
        if (first) {
          first = false;
          throw new Error('broken layout');
        }
        return real(...a);
      };
      dock.load({ id: 'edit', name: '', dock: null });
    });
    await page.getByRole('status').filter({ hasText: 'no se pudo abrir' }).waitFor();
    assert.deepEqual((await groups(page))[0], ['map', 'screen', 'system']);
    step('a layout that fails to open falls back to the built-in one');

    // Phone: one panel at a time, bottom bar, the inspector as a sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.sim-phone-nav').waitFor();
    assert.equal(await page.locator('.dv-dockview').count(), 0);
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Más' }).click();
    await page.getByRole('menuitemradio', { name: 'Escenario' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view [data-preview] [data-device]').length === 2);
    await page.getByRole('button', { name: 'Inspector' }).click();
    await page.locator('.sim-sheet [data-panel="inspector"]').waitFor();
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Mapa' }).click();
    await page.locator('.sim-phone-view [data-panel="map"]').waitFor();
    step('phone layout');
    await page.setViewportSize({ width: 1280, height: 800 });
    await ready(page);

    assert.deepEqual(errors, []);
    step('no errors');
  } finally {
    await browser.close();
  }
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
