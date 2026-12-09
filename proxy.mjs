// A narrow forwarding proxy for the browser build: book catalogues and
// downloads from sites that send no CORS headers. Only the hosts below are
// reachable, only GET, and redirects are followed server-side.
// (The phone app does not need this: it fetches natively.)
import { Readable } from 'node:stream';

export const PROXY_HOSTS = new Set([
  'www.gutenberg.org',
  'gutenberg.org',
  'gutendex.com',
  'standardebooks.org',
  'archive.org',
  'ws-export.wmcloud.org',
  'storyweaver.org.in',
  'en.wikisource.org',
]);

const MAX = 120 * 1024 * 1024;

export async function handleProxy(req, res) {
  const u = new URL(req.url, 'http://localhost').searchParams.get('u') || '';
  let target;
  try {
    target = new URL(u);
  } catch {
    res.writeHead(400).end('Bad URL');
    return;
  }
  if (req.method !== 'GET' || target.protocol !== 'https:' || !PROXY_HOSTS.has(target.host)) {
    res.writeHead(403).end('Host not allowed');
    return;
  }
  try {
    const upstream = await fetch(target, { redirect: 'follow', headers: { 'user-agent': 'Quire/1.0 (ebook reader)', accept: req.headers.accept || '*/*' } });
    const len = Number(upstream.headers.get('content-length') || 0);
    if (len > MAX) {
      res.writeHead(413).end('Too large');
      return;
    }
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'public, max-age=3600',
      ...(len ? { 'content-length': String(len) } : {}),
    });
    if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
    else res.end();
  } catch {
    res.writeHead(502).end('Upstream error');
  }
}
