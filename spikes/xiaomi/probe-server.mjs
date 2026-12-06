// Serves the probe pages on 127.0.0.1:5190 for the phone (adb reverse): /, /services and /answer, nothing else.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const pages = { '/': './probe/index.html', '/services': './probe/services.html', '/answer': './probe/answer.html' };
createServer((req, res) => {
  const file = pages[new URL(req.url, 'http://x').pathname];
  const page = file ? readFileSync(new URL(file, import.meta.url)) : null;
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page ?? 'not found');
}).listen(5190, '127.0.0.1', () => console.log('probe on 5190'));
