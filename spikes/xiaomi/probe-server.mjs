// Serves the probe pages on 127.0.0.1:5190 for the phone (adb reverse): /, /services and /answer, nothing else.
// /mailbox holds one text: POST puts it, GET reads it (the offer probe takes the PC's answer from it).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const pages = { '/': './probe/index.html', '/services': './probe/services.html', '/answer': './probe/answer.html' };
let mailbox = '';
createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/mailbox') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => ((mailbox = body), res.writeHead(204).end()));
    } else res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(mailbox);
    return;
  }
  const file = pages[path];
  const page = file ? readFileSync(new URL(file, import.meta.url)) : null;
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page ?? 'not found');
}).listen(5190, '127.0.0.1', () => console.log('probe on 5190'));
