import { chromium, firefox } from 'playwright-core';
import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SPIKES = fileURLToPath(new URL('..', import.meta.url));
export const RESULTS = join(SPIKES, 'results');
mkdirSync(RESULTS, { recursive: true });

export const BASE = process.env.BASE || 'http://localhost:5173';

function firefoxPath() {
  const base = join(process.env.LOCALAPPDATA, 'ms-playwright');
  const dir = readdirSync(base).find((d) => d.startsWith('firefox-'));
  if (!dir) throw new Error('no playwright firefox found');
  const exe = join(base, dir, 'firefox', 'firefox.exe');
  if (!existsSync(exe)) throw new Error('firefox.exe missing at ' + exe);
  return exe;
}

export async function launch(name, extraArgs = []) {
  if (name === 'chrome') {
    return chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--mute-audio', ...extraArgs],
    });
  }
  if (name === 'firefox') {
    return firefox.launch({
      executablePath: firefoxPath(),
      headless: true,
      firefoxUserPrefs: { 'media.volume_scale': '0.0' },
    });
  }
  throw new Error('unknown browser ' + name);
}

export function save(name, data) {
  const file = join(RESULTS, name);
  writeFileSync(file, JSON.stringify(data, null, 2));
  console.log('saved', file);
}
