// Library operations: importing files, adding classics / Gutenberg titles,
// and loading a book's file for the reader.
import { CLASSICS, classicUrl } from './classics';
import { db, uid, type BookMeta, type Format } from './db';
import { parseEpub, parseHtml, parseText, thumbnail, type ReflowBook } from './formats';

export function formatOf(name: string, type = ''): Format | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'epub' || type === 'application/epub+zip') return 'epub';
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
  if (ext === 'txt' || ext === 'md' || type.startsWith('text/plain')) return 'txt';
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return 'html';
  return null;
}

export async function allBooks() {
  return db.all<BookMeta>('books');
}

/** First launch: put the bundled classics on the shelf (files load on first open). */
export async function seedClassics() {
  if (localStorage.getItem('quire.seeded')) return;
  const existing = new Set((await allBooks()).map((b) => b.gid));
  let t = Date.now();
  for (const c of CLASSICS) {
    if (existing.has(c.gid)) continue;
    const meta: BookMeta = {
      id: `pg-${c.gid}`, title: c.title, author: c.author, format: 'epub', addedAt: t--, progress: 0,
      collections: ['Classics'], source: 'classic', gid: c.gid, url: classicUrl(c.gid), hasFile: false, description: c.blurb,
    };
    await db.put('books', meta);
  }
  localStorage.setItem('quire.seeded', '1');
}

export async function importFile(file: File): Promise<BookMeta> {
  const format = formatOf(file.name, file.type);
  if (!format) throw new Error(`${file.name}: unsupported format. Use EPUB, PDF, TXT or HTML.`);
  if (/\.(azw3?|kfx|mobi|prc)$/i.test(file.name)) throw new Error('Kindle files are DRM-protected and cannot be opened outside Kindle apps.');
  const meta: BookMeta = {
    id: uid(), title: file.name.replace(/\.[^.]+$/, ''), author: 'Unknown author', format, addedAt: Date.now(),
    progress: 0, collections: [], source: 'import', hasFile: true,
  };
  if (format === 'epub') {
    const book = await parseEpub(file);
    meta.title = book.title;
    meta.author = book.author;
    meta.language = book.language;
    meta.description = book.description.slice(0, 600);
    if (book.coverBlob) meta.coverUrl = await thumbnail(book.coverBlob);
    book.dispose();
  } else if (format === 'pdf') {
    const { openPdf } = await import('./reader/pdf');
    const doc = await openPdf(await file.arrayBuffer());
    const info: any = (await doc.getMetadata().catch(() => null))?.info ?? {};
    if (info.Title?.trim()) meta.title = info.Title.trim();
    if (info.Author?.trim()) meta.author = info.Author.trim();
    try {
      const page = await doc.getPage(1);
      const vp = page.getViewport({ scale: 320 / page.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas');
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp }).promise;
      meta.coverUrl = c.toDataURL('image/jpeg', 0.8);
    } catch {
      /* no thumbnail */
    }
    doc.close();
  }
  await db.put('files', file, meta.id);
  await db.put('books', meta);
  return meta;
}

export async function addFromGutenberg(g: { id: number; title: string; author: string; summary?: string; language?: string }): Promise<BookMeta> {
  const id = `pg-${g.id}`;
  const existing = await db.get<BookMeta>('books', id);
  if (existing) return existing;
  const res = await fetchGutenbergEpub(g.id);
  const blob = await res.blob();
  const meta: BookMeta = {
    id, title: g.title, author: g.author, format: 'epub', addedAt: Date.now(), progress: 0, collections: [],
    source: 'gutenberg', gid: g.id, hasFile: true, description: g.summary?.slice(0, 600), language: g.language,
  };
  await parseEpub(blob).then((b) => b.dispose()); // validate before saving
  await db.put('files', blob, id);
  await db.put('books', meta);
  return meta;
}

async function fetchGutenbergEpub(gid: number) {
  // gutenberg.org does not send CORS headers, so go through our proxy first.
  const paths = [`/gutenberg/cache/epub/${gid}/pg${gid}.epub`, `https://www.gutenberg.org/cache/epub/${gid}/pg${gid}.epub`];
  let lastErr: unknown;
  for (const p of paths) {
    try {
      const r = await fetch(p);
      const type = r.headers.get('content-type') || '';
      if (r.ok && !type.includes('text/html')) return r;
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`Could not download this book (${String((lastErr as Error)?.message ?? lastErr)}). Run the app with "npm start" or "npm run dev" so the Gutenberg proxy is available.`);
}

export async function bookFile(meta: BookMeta): Promise<Blob> {
  const stored = await db.get<Blob>('files', meta.id);
  if (stored) return stored;
  if (meta.url) {
    // Classics may be stored as .json ({ b64 }) on hosts that cannot serve .epub.
    const url = import.meta.env.VITE_CLASSICS_JSON ? meta.url.replace(/\.epub$/, '.json') : meta.url;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not load ${meta.title}`);
    let blob: Blob;
    if (url.endsWith('.json')) {
      const bin = atob((await r.json()).b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: 'application/epub+zip' });
    } else blob = await r.blob();
    await db.put('files', blob, meta.id);
    meta.hasFile = true;
    await db.put('books', meta);
    return blob;
  }
  throw new Error('The file for this book is missing.');
}

export async function loadReflow(meta: BookMeta, blob: Blob): Promise<ReflowBook> {
  if (meta.format === 'epub') return parseEpub(blob);
  if (meta.format === 'txt') return parseText(blob, meta.title);
  return parseHtml(blob, meta.title);
}

export async function deleteBook(id: string) {
  await db.del('books', id);
  await db.del('files', id);
  for (const a of await db.byBook(id)) await db.del('annotations', a.id);
}
