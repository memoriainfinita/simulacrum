// SPDX-License-Identifier: GPL-3.0-or-later
// Renders the app icons from the logo (6, the viewfinder) with Playwright's
// headless Firefox, no extra dependencies: `pnpm --dir packages/app icons`.
// Two kinds: "any" and "maskable" (the logo inside the safe zone), plus the
// square icon iOS wants and the SVG favicon. Pattern taken from scaena.
import { firefox } from 'playwright-core';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Brand board AC: the app icon is the dark tile with the logo in text colour and orchid.
const TILE = '#14171c';
const TEXT = '#e6e8ec';
const ACCENT = '#b183f0';
const glyph =
  `<g fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M8 22V14C8 10.7 10.7 8 14 8H22" stroke="${TEXT}"/>` +
  `<path d="M56 42V50C56 53.3 53.3 56 50 56H42" stroke="${ACCENT}"/>` +
  `<path d="M42 8H50C53.3 8 56 10.7 56 14V22M8 42V50C8 53.3 10.7 56 14 56H22" stroke="${TEXT}" stroke-opacity=".4"/>` +
  `<circle cx="32" cy="32" r="5" fill="${ACCENT}" stroke="none"/></g>`;

const svg = (kind) => {
  // Full bleed: Firefox cannot take screenshots with a transparent background, and a square icon is what iOS wants.
  // The glyph is smaller in the maskable one so a circular mask never cuts it.
  const scale = kind === 'any' ? 0.78 : 0.58;
  const radius = kind === 'favicon' ? 14 : 0;
  const s = kind === 'favicon' ? 0.86 : scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${radius}" fill="${TILE}"/><g transform="translate(32 32) scale(${s}) translate(-32 -32)">${glyph}</g></svg>`;
};

function firefoxPath() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return dir ? join(root, dir, 'firefox', 'firefox.exe') : undefined;
}

const jobs = [
  ['icon-192.png', 192, 'any'],
  ['icon-512.png', 512, 'any'],
  ['icon-maskable-512.png', 512, 'maskable'],
  ['apple-touch-icon.png', 180, 'maskable'],
];

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/favicon.svg', svg('favicon') + '\n');
console.log('wrote favicon.svg');
const browser = await firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
for (const [file, size, kind] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0">${svg(kind).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: `public/icons/${file}` });
  await page.close();
  console.log('wrote', file);
}
await browser.close();
