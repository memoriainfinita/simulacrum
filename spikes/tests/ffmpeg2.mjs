import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { launch, save, BASE, RESULTS } from './lib.mjs';

const OUT = join(RESULTS, 'ffmpeg2');
const PC = join(RESULTS, 'pc');
mkdirSync(OUT, { recursive: true });
mkdirSync(PC, { recursive: true });
const SRC = join(RESULTS, 'render', 'chrome-A.mp4');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IDS = ['loaded', 'vp9_small', 'opus_audio', 'mp3_audio', 'flac_audio', 'aac_audio', 'done'];
for (const id of IDS) rmSync(join(PC, `pc-ffmpeg-${id}.json`), { force: true });

function probe(file) {
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }));
    return { streams: j.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, profile: s.profile, pix: s.pix_fmt, w: s.width, h: s.height, frames: s.nb_frames, rate: s.r_frame_rate, sr: s.sample_rate, ch: s.channels })), duration: Number(j.format.duration) };
  } catch (e) { return { error: String(e.stderr || e.message).slice(0, 200) }; }
}
function ssim(a, b, frames) {
  const f = `[0:v]scale=360:780${frames ? `,trim=end_frame=${frames}` : ''}[a];[1:v]scale=360:780[b];[a][b]ssim`;
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', f, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}

const out = { source: probe(SRC), jobs: [] };
const browser = await launch('chrome');
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 200)));
  await page.goto(`${BASE}/pages/ffmpeg2.html`);
  for (const id of IDS.slice(1)) {
    const f = join(PC, `pc-ffmpeg-${id}.json`);
    const t0 = Date.now();
    while (!existsSync(f) && Date.now() - t0 < 480000) await sleep(1500);
    if (!existsSync(f)) { console.log(`${id}: sin resultado tras 8 min`); out.jobs.push({ id, timeout: true }); break; }
    await sleep(300);
    const r = JSON.parse(readFileSync(f, 'utf8'));
    if (id === 'done') { out.done = r; break; }
    const { data, ...rest } = r;
    if (data) {
      const file = join(OUT, r.out);
      writeFileSync(file, Buffer.from(data, 'base64'));
      rest.probe = probe(file);
      if (/vp9|vp8|h265/.test(id)) rest.ssimVsSource = ssim(SRC, file, id === 'h265_30f' ? 30 : 0);
    }
    out.jobs.push(rest);
    console.log(JSON.stringify({ id, exitCode: rest.exitCode, ms: rest.ms, size: rest.size, speed: rest.speed, ssim: rest.ssimVsSource, err: rest.err, streams: rest.probe && (rest.probe.streams || rest.probe.error) }));
  }
} finally {
  await browser.close();
}
save('ffmpeg2c.json', out);
