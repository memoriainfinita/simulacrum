// SPDX-License-Identifier: GPL-3.0-or-later
// What NVDA says (silent synth, read from its log) while the editor's dock is
// used with the keyboard: tabs, F6 between groups, the tab menu, hiding and
// showing a panel (the dock's announcements), the Paneles dialog, a splitter.
// Needs the dev server and the portable NVDA kept with tessellae's tests.
//   node spikes/tests/nvda-dock.mjs [firefox|chrome]
// The PC must be left alone while it runs: NVDA follows the window in front.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TESSELLAE = 'D:/DOCS/CODELAB/2_finished/tessellae/pruebas';
const { arrancarNvda, pararNvda, lanzarNavegador, leerHabla, msDelDia } = await import(pathToFileURL(join(TESSELLAE, 'lib/nvda.mjs')).href);
const NVDA = join(TESSELLAE, '.nvda');
const LOG = join(process.env.TEMP, 'sim-nvda-dock.log');
const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const motor = process.argv[2] ?? 'firefox';

let title = '';
const activar = () =>
  spawnSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).AppActivate('${title.replace(/'/g, "''")}')`], { encoding: 'utf8' }).stdout.trim();

const pasos = [];
let browser;
let version;
try {
  await arrancarNvda(NVDA, LOG);
  browser = await lanzarNavegador(motor);
  version = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  await page.goto(`${BASE}?editor&mute`);
  await page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 15000 });
  title = await page.title();
  activar();
  await page.waitForTimeout(3000); // NVDA reads the page on load, outside any step

  const tab = (name) => page.locator('.dv-tab', { hasText: name }).first();
  const focused = () => page.evaluate(() => {
    const a = document.activeElement;
    return a ? `${a.tagName.toLowerCase()} ${a.getAttribute('role') ?? ''} ${(a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 40)}` : null;
  });
  async function paso(nombre, accion) {
    const activa = activar();
    await page.waitForTimeout(300);
    const t0 = msDelDia();
    await accion();
    await page.waitForTimeout(1800);
    pasos.push({ nombre, t0, t1: msDelDia(), activa, foco: await focused() });
  }

  await tab('Mapa').click();
  await page.waitForTimeout(500);
  await paso('pestaña', () => tab('Mapa').focus());
  await paso('flecha', () => page.keyboard.press('ArrowRight'));
  await paso('f6', () => page.keyboard.press('F6'));
  await paso('menu', () => page.keyboard.press('Shift+F10'));
  await paso('menu-abajo', () => page.keyboard.press('ArrowDown'));
  await paso('menu-escape', () => page.keyboard.press('Escape'));
  const hidden = await page.evaluate(() => document.activeElement?.textContent?.trim());
  await paso('ocultar', async () => {
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Ocultar el panel' }).focus();
    await page.keyboard.press('Enter');
  });
  await paso('paneles', async () => {
    await page.getByRole('button', { name: 'Paneles', exact: true }).focus();
    await page.keyboard.press('Enter');
  });
  await paso('mostrar', async () => {
    await page.getByRole('checkbox', { name: hidden, exact: true }).focus();
    await page.keyboard.press('Space');
  });
  await paso('paneles-escape', () => page.keyboard.press('Escape'));
  await paso('separador', () => page.locator('.dv-sash[aria-orientation="vertical"]').first().focus());
  await paso('separador-mover', () => page.keyboard.press('ArrowRight'));
  await paso('zoom', async () => {
    await page.locator('.dv-tab', { hasText: 'Pantalla' }).first().click();
    await page.locator('.sim-zoom').getByRole('button').nth(1).focus();
    await page.keyboard.press('Enter');
  });
} finally {
  await browser?.close();
  pararNvda(NVDA);
}

const habla = await leerHabla(LOG);
for (const p of pasos) p.habla = habla.filter((h) => h.ms >= p.t0 && h.ms <= p.t1).map((h) => h.texto);
const out = join(import.meta.dirname, '..', 'results', 'nvda-dock');
mkdirSync(out, { recursive: true });
const file = join(out, `${motor}.json`);
writeFileSync(file, JSON.stringify({ fecha: new Date().toISOString(), motor, navegador: version, pasos }, null, 1));
console.log(`${motor} ${version}`);
for (const p of pasos) console.log(`${p.nombre.padEnd(16)} ${p.activa === 'True' ? '' : '[NO DELANTE] '}foco=${p.foco}\n    ${JSON.stringify(p.habla)}`);
console.log('->', file);
