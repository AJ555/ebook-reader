// Production server for the browser build: serves ./dist and proxies book
// catalogues/downloads from sites that send no CORS headers (see proxy.mjs).
// Usage: npm run build && npm start   (PORT defaults to 5173)
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { handleProxy } from './proxy.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const port = Number(process.env.PORT) || 5173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.epub': 'application/epub+zip', '.png': 'image/png', '.jpg': 'image/jpeg',
};
// Only book files and covers may be proxied.
const ALLOWED = /^\/cache\/epub\/\d+\/pg\d+(-images)?(\.epub|\.cover\.medium\.jpg)$/;

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/proxy') return handleProxy(req, res);
  if (url.pathname.startsWith('/gutenberg/')) {
    const path = url.pathname.slice('/gutenberg'.length);
    if (!ALLOWED.test(path)) return res.writeHead(404).end();
    try {
      const upstream = await fetch(`https://www.gutenberg.org${path}`, { redirect: 'follow' });
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream', 'cache-control': 'public, max-age=86400' });
      if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
      else res.end();
    } catch {
      res.writeHead(502).end('Upstream error');
    }
    return;
  }
  let file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(root, 'index.html'); // SPA fallback
  }
  try {
    const s = await stat(file);
    const immutable = file.includes(`${join(root, 'assets')}`);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': s.size, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`Quire running at http://localhost:${port}`));
