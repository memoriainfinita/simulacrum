// SPDX-License-Identifier: GPL-3.0-or-later
// Inicio and the project (boards O, L, W, U): the example opened as a copy,
// saved by itself, a second tab read-only with "Editar aquí", duplicate,
// export and import of the .simulacrum, rename, delete, a new project, a
// backup recovered, a project of a later format, and Settings (light theme,
// a changed shortcut). Needs the dev server.
//   node packages/app/e2e/project.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

const editorReady = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 15000 });
const homeReady = (page) => page.locator('.sim-home-main h2').first().waitFor({ timeout: 10000 });
const cards = (page) => page.locator('#sim-recent ~ .sim-cards .sim-card-name, section:has(#sim-recent) .sim-card-name');
const cardNames = async (page) => (await cards(page).allTextContents()).map((s) => s.trim());
const projectId = (page) => new URL(page.url()).searchParams.get('project');
const saved = (page) => page.waitForFunction(() => globalThis.simEditor.store.saveState.value === 'saved', null, { timeout: 5000 });
const menu = async (page, item) => {
  await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await page.locator('.sim-project-menu').getByRole('button', { name: item }).click();
};
const cardMenu = async (page, name, item) => {
  await page.getByRole('button', { name: `Acciones de ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};

async function run(name, downloads) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => isError(m) && errors.push(m.text()));
  };
  watch(page);
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    // Inicio is the app's first screen.
    await page.goto(`${BASE}?example=marta`);
    await homeReady(page);
    assert.equal(await cards(page).count(), 0);
    await page.getByText('Todavía no hay proyectos en este navegador.').waitFor();
    const example = page.locator('section:has(#sim-examples) .sim-card');
    await example.locator('.sim-still').first().waitFor();
    step('Inicio: no projects, the example with its start screens drawn');

    await example.getByRole('button', { name: 'Abrir como copia' }).click();
    await editorReady(page);
    const first = projectId(page);
    assert.match(first, /^p-/);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.project.value.id), first);
    // The editor is drawn at once and the example's media are copied behind it, with their progress (2026-12-28).
    await page.waitForFunction(() => globalThis.simEditor.ctx.session.copying.value === null && globalThis.simEditor.ctx.session.missing.value.length === 0, null, { timeout: 30000 });
    // A change saves itself.
    await page.getByRole('button', { name: '+ Pantalla' }).click();
    await saved(page);
    const screens = await page.evaluate(() => globalThis.simEditor.store.participant.value.screens.length);
    step('the example opens as a copy with an id of its own; a change saves itself');

    // A second tab gets it read-only; "Editar aquí" moves the editing there.
    const second = await context.newPage();
    watch(second);
    await second.goto(page.url());
    await editorReady(second);
    await second.getByText('Este proyecto está abierto en otra pestaña').waitFor();
    assert.equal(await second.evaluate(() => globalThis.simEditor.store.readOnly.value), true);
    assert.equal(await second.evaluate(() => globalThis.simEditor.store.participant.value.screens.length), screens, 'sees what the first saved');
    await second.getByRole('button', { name: '+ Pantalla' }).click();
    assert.equal(await second.evaluate(() => globalThis.simEditor.store.participant.value.screens.length), screens, 'read-only refuses edits');
    await second.getByRole('button', { name: 'Editar aquí' }).click();
    await second.waitForFunction(() => globalThis.simEditor?.store.readOnly.value === false, null, { timeout: 10000 });
    await page.getByText('Este proyecto está abierto en otra pestaña').waitFor();
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.readOnly.value), true);
    await second.close();
    step('a second tab is read-only until "Editar aquí", and then the first one is');

    // Back to Inicio from the Project menu: the project is first, with its counts.
    await page.goto(page.url());
    await editorReady(page);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.readOnly.value), false, 'the lock was let go with the tab');
    await menu(page, 'Inicio');
    await homeReady(page);
    assert.deepEqual(await cardNames(page), ['Llamada de Marta']);
    await page.locator('.sim-card .sim-still').first().waitFor();
    step('Inicio lists it with its thumbnail');

    // Duplicate, export, import as a copy.
    await cardMenu(page, 'Llamada de Marta', 'Duplicar');
    await page.waitForFunction(() => document.querySelectorAll('section:has(#sim-recent) .sim-card').length === 2);
    assert.deepEqual((await cardNames(page)).sort(), ['Llamada de Marta', 'Llamada de Marta (2)']);
    const exported = page.waitForEvent('download');
    await cardMenu(page, 'Llamada de Marta', 'Exportar .simulacrum');
    const file = join(downloads, `${name}.simulacrum`);
    const download = await exported;
    assert.equal(download.suggestedFilename(), 'Llamada de Marta.simulacrum');
    await download.saveAs(file);
    await page.getByText('Proyecto exportado.').waitFor();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await (await chooser).setFiles(file);
    await page.getByText('importado como copia').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('section:has(#sim-recent) .sim-card').length === 3);
    assert.ok((await cardNames(page)).includes('Llamada de Marta (3)'));
    step('Duplicar, Exportar .simulacrum and Importar (as a copy, the id being here)');

    // The imported copy carries the media and the change.
    await page.locator('.sim-card-open', { hasText: 'Llamada de Marta (3)' }).click();
    await editorReady(page);
    assert.equal(await page.evaluate(() => globalThis.simEditor.ctx.session.missing.value.length), 0, 'imported media load');
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.participant.value.screens.length), screens);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.project.value.trash.length), 0);
    step('the imported project opens with its media and the change');

    // Rename and delete from Inicio.
    await page.goto(`${BASE}?example=marta`);
    await homeReady(page);
    await cardMenu(page, 'Llamada de Marta (3)', 'Cambiar nombre');
    await page.getByLabel('Nombre del proyecto').fill('Ensayo');
    await page.getByRole('button', { name: 'Cambiar', exact: true }).click();
    await page.locator('.sim-card-name', { hasText: 'Ensayo' }).waitFor();
    await cardMenu(page, 'Ensayo', 'Eliminar');
    await page.getByRole('dialog', { name: 'Eliminar «Ensayo»' }).getByRole('button', { name: 'Eliminar', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('section:has(#sim-recent) .sim-card').length === 2);
    assert.ok(!(await cardNames(page)).includes('Ensayo'));
    step('Cambiar nombre, and Eliminar after confirming');

    // Without space: said, with nothing half made left behind (2026-12-30).
    const folders = () =>
      page.evaluate(async () => {
        const names = [];
        for await (const [n] of await (await navigator.storage.getDirectory()).getDirectoryHandle('projects')) names.push(n);
        return names.sort();
      });
    const held = await folders();
    await page.evaluate(() => {
      const proto = FileSystemFileHandle.prototype;
      globalThis.simWritable = proto.createWritable;
      proto.createWritable = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
    });
    await cardMenu(page, 'Llamada de Marta', 'Duplicar');
    await page.getByRole('alert').filter({ hasText: 'No queda espacio en este navegador' }).waitFor();
    assert.deepEqual(await folders(), held, 'no folder left by the copy');
    const again = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await (await again).setFiles(file);
    await page.getByRole('alert').filter({ hasText: 'no cabe en el espacio que queda' }).waitFor();
    assert.deepEqual(await folders(), held, 'no folder left by the import');
    assert.equal(await cards(page).count(), 2);
    await page.evaluate(() => {
      FileSystemFileHandle.prototype.createWritable = globalThis.simWritable;
      globalThis.simDelete = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = () => {
        throw new DOMException('no', 'UnknownError');
      };
    });
    await cardMenu(page, 'Llamada de Marta (2)', 'Eliminar');
    const del = page.getByRole('dialog', { name: 'Eliminar «Llamada de Marta (2)»' });
    await del.getByRole('button', { name: 'Eliminar', exact: true }).click();
    await del.getByRole('alert').filter({ hasText: 'No se pudo hacer' }).waitFor();
    assert.equal(await del.getByRole('button', { name: 'Eliminar', exact: true }).isEnabled(), true);
    await page.evaluate(() => (IDBObjectStore.prototype.delete = globalThis.simDelete));
    await page.keyboard.press('Escape');
    step('no space or a failure: Inicio says so and leaves nothing half made');

    // A change that could not be saved is not left behind: the menu says so and stays; Ctrl+S tries again.
    await page.locator('.sim-card-open').filter({ has: page.getByText('Llamada de Marta (2)', { exact: true }) }).click();
    await editorReady(page);
    await page.evaluate(() => {
      globalThis.simPut = IDBObjectStore.prototype.put;
      // As the browser does without space: the transaction is dropped.
      IDBObjectStore.prototype.put = function () {
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {
            // The other write of the same save did it.
          }
        });
      };
    });
    await page.getByRole('button', { name: '+ Pantalla' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.saveState.value === 'failed', null, { timeout: 5000 });
    await menu(page, 'Inicio');
    await page.getByText('Los últimos cambios no se pudieron guardar').waitFor();
    assert.ok(projectId(page), 'still in the editor');
    await page.evaluate(() => (IDBObjectStore.prototype.put = globalThis.simPut));
    await page.keyboard.press('Control+s');
    await saved(page);
    await menu(page, 'Inicio');
    await homeReady(page);
    step('an unsaved change keeps the editor open; Ctrl+S saves it');

    // A new project: a name and a first device.
    await page.getByRole('button', { name: 'Nuevo proyecto' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo proyecto' });
    await dialog.getByLabel('Nombre del proyecto').fill('Oficina');
    await dialog.getByLabel('PC', { exact: true }).check();
    await dialog.getByRole('button', { name: 'Crear' }).click();
    await editorReady(page);
    const created = await page.evaluate(() => {
      const p = globalThis.simEditor.store.project.value;
      return { name: p.name, devices: p.devices.map((d) => d.type), scenes: p.scenes.length, screens: p.scenes[0].participants[0].screens.length };
    });
    assert.deepEqual(created, { name: 'Oficina', devices: ['pc'], scenes: 1, screens: 1 });
    step('Nuevo proyecto: one scene, the device chosen, an empty map');

    // A backup of how it was on opening, recovered as a project of its own.
    await page.goto(`${BASE}?example=marta&editor&project=${first}`);
    await editorReady(page);
    await menu(page, 'Ajustes');
    const settings = page.getByRole('dialog', { name: 'Ajustes' });
    await settings.getByRole('button', { name: 'Almacenamiento' }).click();
    const recover = settings.getByRole('button', { name: 'Recuperar', exact: true });
    // One backup per opening that found it changed: the copy as made, then with the new screen.
    await recover.nth(1).waitFor();
    await recover.last().click();
    await page.waitForURL((u) => !u.href.includes(first));
    await editorReady(page);
    assert.notEqual(projectId(page), first);
    assert.match(await page.evaluate(() => globalThis.simEditor.store.project.value.name), /\(recuperado\)/);
    step('Recuperar opens a backup as a separate project');

    // Settings: the light theme reaches the editor and stays; a changed shortcut works.
    await menu(page, 'Ajustes');
    await settings.getByLabel('Claro').check();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.sim-topbar')).backgroundColor), 'rgb(255, 255, 255)');
    await settings.getByRole('button', { name: 'Accesibilidad' }).click();
    const undo = settings.locator('.sim-shortcut', { hasText: 'Deshacer' }).getByRole('button').first();
    await undo.click();
    await page.keyboard.press('Control+u');
    await settings.locator('.sim-shortcut', { hasText: 'Deshacer' }).getByText('U', { exact: true }).waitFor();
    await settings.getByRole('button', { name: 'Cerrar' }).click();
    await page.reload();
    await editorReady(page);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'theme kept');
    const before = await page.evaluate(() => globalThis.simEditor.store.participant.value.screens.length);
    await page.getByRole('button', { name: '+ Pantalla' }).click();
    await page.locator('.sim-map').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.participant.value.screens.length), before + 1, 'Ctrl+Z no longer undoes');
    await page.keyboard.press('Control+u');
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.participant.value.screens.length), before, 'Ctrl+U undoes');
    step('Ajustes: the light theme, kept; Deshacer moved to Ctrl+U');

    // A project of a later format does not open: it offers to look for an update.
    const newer = await page.evaluate(async () => {
      const { saveProjectAndMeta } = await import('/src/ports/storage.ts');
      const p = structuredClone(globalThis.simEditor.store.project.value);
      p.id = 'p-from-the-future';
      p.formatVersion = 99;
      await saveProjectAndMeta(p.id, p);
      return p.id;
    });
    await page.goto(`${BASE}?example=marta&editor&project=${newer}`);
    await page.getByRole('heading', { name: 'Proyecto de una versión más nueva' }).waitFor();
    await page.getByRole('button', { name: 'Buscar actualización' }).waitFor();
    await page.goto(`${BASE}?example=marta&editor&project=p-nothing`);
    await page.getByRole('heading', { name: 'No existe ese proyecto' }).waitFor();
    step('a later format and a missing project do not open, and say why');

    assert.deepEqual(errors, []);
    step('no errors');
  } finally {
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
const downloads = mkdtempSync(join(tmpdir(), 'sim-e2e-'));
let failed = false;
for (const name of names) {
  console.log(name);
  try {
    await run(name, downloads);
  } catch (e) {
    failed = true;
    console.error(`  ${name}: FAILED`, e);
  }
}
rmSync(downloads, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
