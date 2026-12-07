// Android UI by uiautomator: `node ui.mjs` lists the clickable/text nodes; `node ui.mjs tap "<exact text or content-desc>"`
// taps the node with that exact text (fails if none or several); `node ui.mjs key BACK`. Read the list before each
// tap: a tap by coordinates lands on whatever is under it, and on other apps that can be the user's own data.
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const OUT = join(tmpdir(), 'sim-ui.xml');
const adb = (...a) => spawnSync('adb', a, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const dump = () => {
  for (let i = 0; i < 3; i++) {
    adb('shell', 'rm -f /sdcard/sim-ui.xml');
    adb('shell', 'uiautomator dump /sdcard/sim-ui.xml');
    rmSync(OUT, { force: true });
    adb('pull', '/sdcard/sim-ui.xml', OUT);
    try { const x = readFileSync(OUT, 'utf8'); adb('shell', 'rm -f /sdcard/sim-ui.xml'); return x; } catch {}
  }
  throw new Error('no dump');
};
const nodes = (xml) => [...xml.matchAll(/<node ([^>]*)>?/g)].map((m) => {
  const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
  const b = a.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/).slice(1).map(Number);
  return { text: a.text, desc: a['content-desc'], id: a['resource-id'], click: a.clickable === 'true', b };
});
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'key') { console.log(adb('shell', 'input', 'keyevent', arg).stderr || 'ok'); process.exit(0); }
const all = nodes(dump());
if (cmd === 'tap') {
  const hit = all.filter((n) => n.text === arg || n.desc === arg);
  if (hit.length !== 1) { console.log(`FOUND ${hit.length} for "${arg}"`); process.exit(1); }
  const [l, t, r, bt] = hit[0].b;
  const res = adb('shell', 'input', 'tap', String((l + r) >> 1), String((t + bt) >> 1));
  console.log('tapped', arg, hit[0].b.join(','), res.stderr.trim());
} else {
  for (const n of all) if (n.text || n.desc) console.log(`${n.click ? '*' : ' '} [${n.b.join(',')}] ${n.text || ''}${n.desc ? ` {${n.desc}}` : ''}`);
}
