import { createServer } from 'node:http';
import { createReadStream, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT || 5173);
const ISOLATE = process.env.ISOLATE === '1';
const MBOX = new Map();

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/mbox/')) {
      const key = url.pathname.slice(6).replace(/[^a-z0-9_-]/gi, '').slice(0, 30);
      if (req.method === 'POST') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => { MBOX.set(key, Buffer.concat(chunks).toString('utf8')); res.writeHead(200).end('ok'); });
        return;
      }
      if (req.method === 'DELETE') { MBOX.delete(key); res.writeHead(200).end('ok'); return; }
      if (MBOX.has(key)) { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(MBOX.get(key)); return; }
      res.writeHead(404).end('empty');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/result') {
      const name = (url.searchParams.get('name') || 'result').replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'result';
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const dir = join(ROOT, 'results', name.startsWith('pc-') ? 'pc' : 'phone');
        mkdirSync(dir, { recursive: true });
        const file = join(dir, `${name}.json`);
        writeFileSync(file, Buffer.concat(chunks));
        console.log('result saved', file);
        res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      });
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(ROOT, rel));
    if (file !== ROOT && !file.startsWith(ROOT + sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const st = statSync(file);
    if (!st.isFile()) throw new Error('not a file');
    const headers = {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };
    if (process.env.CORS === '1') headers['Access-Control-Allow-Origin'] = '*';
    if (ISOLATE) {
      headers['Cross-Origin-Opener-Policy'] = 'same-origin';
      headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
      let end = range[1] === '' || range[2] === '' ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
        return;
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end('not found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`spikes server on http://0.0.0.0:${PORT} (isolate=${ISOLATE})`);
});
