// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of scenes and devices (block 9): the scene menu, a new scene
// and its undo, the scene settings, adding a device, its settings, taking it
// out of the scene and the trash. Chrome and Firefox, silent. Needs the dev
// server (pnpm --dir packages/app dev).
//   node packages/app/e2e/scenes.e2e.mjs [chrome|firefox ...]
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

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelectorAll('[data-screen-node]').length === 4, null, { timeout: 10000 });
const project = (page) => page.evaluate(() => globalThis.simEditor.store.project.value);
const sceneId = (page) => page.evaluate(() => globalThis.simEditor.store.sceneId.value);
const lastLabel = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.at(-1)?.label.code);
const steps = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.length);

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  const topbar = page.locator('.sim-topbar');
  const inspector = page.locator('.sim-inspector');
  const sceneMenu = async (item) => {
    await topbar.locator('.sim-scene-button').click();
    await page.locator('.sim-scene-menu').getByRole('button', { name: item, exact: true }).click();
  };
  const trashDialog = page.getByRole('dialog', { name: 'Papelera' });
  const openTrash = async () => {
    await topbar.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await page.locator('.sim-project-menu').getByRole('button', { name: /Papelera/ }).click();
    await trashDialog.waitFor();
  };
  try {
    await page.goto(EDITOR);
    await ready(page);
    const scene1 = await sceneId(page);

    // The last scene cannot go to the trash.
    await topbar.locator('.sim-scene-button').click();
    assert.ok(await page.locator('.sim-scene-menu').getByRole('button', { name: 'Eliminar escena…' }).isDisabled(), 'last scene kept');
    await page.keyboard.press('Escape');
    step('the last scene cannot be deleted');

    // Scene settings: the carrier shows in the phone's status bar.
    await sceneMenu('Ajustes de la escena');
    assert.equal((await page.evaluate(() => globalThis.simEditor.store.selection.value)).kind, 'scene');
    const carrier = inspector.getByLabel('Operador de red');
    await carrier.fill('Portadora');
    await carrier.press('Tab');
    assert.equal((await project(page)).scenes[0].fiction.carrier, 'Portadora');
    await page.waitForFunction(() => [...document.querySelectorAll('.sim-preview, [data-preview]')].some((p) => p.textContent.includes('Portadora')) || document.body.innerText.includes('Portadora'));
    step('carrier set in the scene settings and shown');

    // A new scene with the phone's flow copied; undo returns to the first one.
    await sceneMenu('+ Nueva escena');
    const newScene = page.getByRole('dialog', { name: 'Nueva escena' });
    assert.equal(await newScene.getByLabel('Nombre', { exact: true }).inputValue(), 'Escena 2');
    await newScene.getByLabel('Flujo de Móvil de Ana').selectOption({ label: 'Copiar de Escena 1' });
    await newScene.getByRole('button', { name: 'Crear escena' }).click();
    await newScene.waitFor({ state: 'detached' });
    let p = await project(page);
    assert.equal(p.scenes.length, 2);
    const scene2 = await sceneId(page);
    assert.notEqual(scene2, scene1, 'switched to the new scene');
    const s2 = p.scenes.find((s) => s.id === scene2);
    assert.equal(s2.participants.find((x) => x.deviceId === 'dev-phone').screens.length, 4, 'phone flow copied');
    assert.equal(s2.participants.find((x) => x.deviceId === 'dev-laptop').screens.length, 1, 'laptop starts empty');
    assert.ok(s2.messages.length > 0 && s2.variables.length > 0, 'data copied');
    assert.equal(await topbar.locator('.sim-scene-button').textContent(), 'Escena 2');
    await topbar.getByRole('button', { name: 'Deshacer' }).click();
    assert.equal((await project(page)).scenes.length, 1);
    assert.equal(await sceneId(page), scene1, 'undo goes back to the remaining scene');
    step('new scene with a copied flow, then undone');

    // Duplicate, edit the copy, go back to the first scene: undo switches to the copy first.
    await sceneMenu('Duplicar escena');
    p = await project(page);
    assert.equal(p.scenes.length, 2);
    const copy = await sceneId(page);
    assert.notEqual(copy, scene1);
    await sceneMenu('Ajustes de la escena');
    await inspector.getByLabel('Operador de red').fill('Copia');
    await inspector.getByLabel('Operador de red').press('Tab');
    await topbar.locator('.sim-scene-button').click();
    await page.locator('.sim-scene-list').getByRole('button', { name: /^Escena 1\b/ }).first().click();
    assert.equal(await sceneId(page), scene1);
    await topbar.getByRole('button', { name: 'Deshacer' }).click();
    assert.equal(await sceneId(page), copy, 'undo of a step in another scene goes there first');
    p = await project(page);
    assert.equal(p.scenes.find((s) => s.id === copy).fiction.carrier, 'Portadora');
    step('duplicated scene; undo switches to the scene of the step');

    // Rename and reorder; then the copy to the trash and back under another name.
    await sceneMenu('Renombrar y reordenar…');
    const arrange = page.getByRole('dialog', { name: 'Renombrar y reordenar' });
    await arrange.getByLabel('Nombre de la escena 2').fill('Ensayo');
    await arrange.getByLabel('Nombre de la escena 2').press('Alt+ArrowUp');
    p = await project(page);
    assert.deepEqual(p.scenes.map((s) => [s.id, s.name]), [[copy, 'Ensayo'], [scene1, 'Escena 1']]);
    await arrange.getByLabel('Nombre de la escena 2').fill('Ensayo');
    await arrange.getByRole('button', { name: 'Cerrar' }).click();
    p = await project(page);
    assert.deepEqual(p.scenes.map((s) => s.name), ['Ensayo', 'Ensayo'], 'the second name is free text, clash allowed');
    await topbar.locator('.sim-scene-button').click();
    await page.locator('.sim-scene-menu').getByRole('button', { name: /Eliminar escena/ }).click();
    await page.locator('.sim-scene-menu').getByRole('alertdialog').getByRole('button', { name: 'Eliminar' }).click();
    p = await project(page);
    assert.deepEqual(p.scenes.map((s) => s.id), [scene1]);
    assert.equal(await sceneId(page), scene1);
    await openTrash();
    await trashDialog.locator('[data-kind="scene"] input[type="checkbox"]').check();
    await trashDialog.getByRole('button', { name: 'Restaurar' }).click();
    const clash = trashDialog.getByRole('region', { name: 'Restaurar Ensayo' });
    await clash.getByText('Restaurar como «Ensayo (2)»').waitFor();
    await clash.getByText('Cambiar el nombre').click();
    await clash.getByLabel('Nombre nuevo').fill('Ensayo B');
    await trashDialog.locator('.sim-restore').getByRole('button', { name: 'Restaurar' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.trash.length === 0);
    p = await project(page);
    assert.deepEqual(p.scenes.map((s) => [s.id, s.name]), [[scene1, 'Ensayo'], [copy, 'Ensayo B']]);
    await trashDialog.getByRole('button', { name: 'Cerrar' }).click();
    step('renamed and reordered; a scene trashed and restored with a new name');

    // Changing the laptop's type asks first, with the rules it loses.
    await page.evaluate(() => globalThis.simEditor.store.setDevice('dev-laptop'));
    await page.evaluate(() => globalThis.simEditor.store.select({ kind: 'device' }));
    await inspector.getByRole('group', { name: 'Tipo' }).getByText('Monitor', { exact: true }).click();
    const ask = inspector.getByRole('alertdialog', { name: 'Tipo' });
    const lost = await ask.locator('p').textContent();
    // The laptop's click rule, once in each of the two scenes, has no place on a monitor.
    assert.equal(lost, '2 reglas dejan de funcionar con este tipo');
    await ask.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal((await project(page)).devices.find((d) => d.id === 'dev-laptop').type, 'pc');
    step(`type change asks first (${lost})`);

    // Add a tablet from the top bar.
    await topbar.getByRole('button', { name: '+ Dispositivo', exact: true }).click();
    const addDevice = page.getByRole('dialog', { name: 'Añadir dispositivo' });
    await addDevice.getByText('Tableta', { exact: true }).click();
    assert.equal(await addDevice.getByLabel('Nombre', { exact: true }).inputValue(), 'Tableta');
    await addDevice.getByRole('button', { name: 'Añadir dispositivo' }).click();
    await addDevice.waitFor({ state: 'detached' });
    p = await project(page);
    const tablet = p.devices.find((d) => d.name === 'Tableta');
    assert.ok(tablet, 'device created');
    assert.equal(tablet.type, 'tablet');
    assert.ok(p.scenes[0].participants.some((x) => x.deviceId === tablet.id), 'and in the scene');
    step('a tablet added to the project and the scene');

    // Its settings: resize fits the elements in the same step.
    await page.evaluate(() => globalThis.simEditor.store.select({ kind: 'device' }));
    await page.evaluate((id) => globalThis.simEditor.store.setDevice(id), tablet.id);
    const resolution = inspector.getByRole('form', { name: 'Resolución' });
    const width = resolution.getByRole('spinbutton', { name: 'Ancho' });
    await width.fill('1024');
    await width.press('Tab');
    await page.waitForFunction((id) => globalThis.simEditor.store.project.value.devices.find((d) => d.id === id).profile.width === 1024, tablet.id);
    assert.equal(await lastLabel(page), 'resizeDevice');
    step('device resized from its Inspector');

    // Out of this scene: the flow goes to the trash and comes back.
    await inspector.getByRole('button', { name: 'Quitar de esta escena' }).click();
    await inspector.getByRole('alertdialog', { name: 'Quitar de esta escena' }).getByRole('button', { name: 'Enviar a la papelera' }).click();
    p = await project(page);
    assert.equal(p.scenes[0].participants.length, 2);
    assert.deepEqual(p.trash.map((e) => e.kind), ['flow']);
    // Back with "Añadir a esta escena…": then the trashed flow cannot come back over it; undo, and it can.
    await sceneMenu('Añadir a esta escena…');
    const addTo = page.getByRole('dialog', { name: /^Añadir a / });
    assert.equal(await addTo.getByLabel('Dispositivo').inputValue(), tablet.id);
    await addTo.getByRole('button', { name: 'Añadir', exact: true }).click();
    assert.equal(await lastLabel(page), 'addToScene');
    assert.equal((await project(page)).scenes[0].participants.length, 3);
    await topbar.locator('.sim-scene-button').click();
    assert.ok(await page.locator('.sim-scene-menu').getByRole('button', { name: 'Añadir a esta escena…' }).isDisabled(), 'nobody left out');
    await page.keyboard.press('Escape');
    await openTrash();
    await trashDialog.locator('[data-kind="flow"] input[type="checkbox"]').check();
    await trashDialog.getByRole('button', { name: 'Restaurar' }).click();
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.notice.value?.code), 'alreadyInScene');
    assert.equal((await project(page)).trash.length, 1);
    await trashDialog.getByRole('button', { name: 'Cerrar' }).click();
    await topbar.getByRole('button', { name: 'Deshacer' }).click();
    assert.equal((await project(page)).scenes[0].participants.length, 2);
    await openTrash();
    await trashDialog.getByRole('button', { name: 'Flujos' }).click();
    assert.equal(await trashDialog.locator('[data-entry]').count(), 1);
    await trashDialog.getByRole('button', { name: 'Medios' }).click();
    assert.equal(await trashDialog.locator('[data-entry]').count(), 0);
    await trashDialog.getByRole('button', { name: 'Todo' }).click();
    await trashDialog.locator('[data-kind="flow"] input[type="checkbox"]').check();
    await trashDialog.getByRole('button', { name: 'Restaurar' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.trash.length === 0);
    assert.equal((await project(page)).scenes[0].participants.length, 3, 'flow restored');
    await trashDialog.getByRole('button', { name: 'Cerrar' }).click();
    step('flow taken out of the scene and restored from the trash');

    // Delete the device, then empty the trash: focus starts on Cancelar, and the history is cut.
    await page.evaluate((id) => globalThis.simEditor.store.setDevice(id), tablet.id);
    await page.evaluate(() => globalThis.simEditor.store.select({ kind: 'device' }));
    await inspector.getByRole('button', { name: 'Eliminar dispositivo' }).click();
    await inspector.getByRole('alertdialog', { name: 'Eliminar dispositivo' }).getByRole('button', { name: 'Enviar a la papelera' }).click();
    p = await project(page);
    assert.equal(p.devices.length, 2);
    assert.deepEqual(p.trash.map((e) => e.kind), ['device']);
    const before = await steps(page);
    await openTrash();
    await trashDialog.getByRole('button', { name: 'Vaciar papelera' }).click();
    const purge = trashDialog.getByRole('alertdialog', { name: 'Eliminar para siempre' });
    await purge.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancelar');
    await purge.getByRole('button', { name: 'Eliminar', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.trash.length === 0);
    assert.ok((await steps(page)) < before, 'history cut at the purge');
    assert.ok(!(await project(page)).devices.some((d) => d.id === tablet.id));
    await trashDialog.getByRole('button', { name: 'Cerrar' }).click();
    step('device deleted and purged; history cut');

    // Safe areas over the screen in the Pantalla panel.
    await page.evaluate(() => globalThis.simEditor.store.setDevice('dev-phone'));
    await page.getByRole('tab', { name: 'Pantalla' }).click();
    const phone = (await project(page)).devices.find((d) => d.id === 'dev-phone');
    const sides = Object.values(phone.profile.safeArea).filter((v) => v > 0).length;
    await page.locator('label', { hasText: 'Zonas seguras' }).locator('input[type="checkbox"]').first().check();
    assert.equal(await page.locator('[data-safe-areas] .sim-safe-area').count(), sides);
    step('safe areas drawn over the screen');

    // Kept across a reload.
    await page.waitForFunction(() => globalThis.simEditor.store.saveState.value === 'saved');
    await page.reload();
    await ready(page);
    p = await project(page);
    assert.equal(p.scenes[0].fiction.carrier, 'Portadora');
    assert.equal(p.devices.length, 2);
    step('kept across a reload');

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
