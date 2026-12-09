// Library operations: importing files, downloading books from the catalogues,
// and loading a book's file for the reader.
import { CLASSICS, classicUrl } from './classics';
import { db, uid, type BookMeta, type Format } from './db';
import { parseEpub, parseHtml, parseText, thumbnail, type ReflowBook } from './formats';
import { get } from './net';

export function formatOf(name: string, type = ''): Format | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'epub' || type === 'application/epub+zip') return 'epub';
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf';
  if (['mobi', 'azw', 'azw3', 'prc'].includes(ext) || /mobipocket|amazon\.ebook|mobi8/.test(type)) return 'mobi';
  if (ext === 'cbz' || /comicbook\+zip|x-cbz/.test(type)) return 'cbz';
  if (ext === 'cbr' || /comicbook-rar|x-cbr/.test(type)) return 'cbr';
  if (ext === 'txt' || ext === 'md' || type.startsWith('text/plain')) return 'txt';
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml' || type.startsWith('text/html')) return 'html';
  return null;
}

export const FORMAT_LABEL: Record<Format, string> = { epub: 'EPUB', pdf: 'PDF', txt: 'Text', html: 'HTML', mobi: 'Kindle', cbz: 'Comic', cbr: 'Comic' };
export const isComic = (f: Format) => f === 'cbz' || f === 'cbr';

/** Work out a file's real format from its first bytes (names and types lie). */
export async function sniffFormat(blob: Blob, hint: Format | null): Promise<Format | null> {
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const ascii = (a: number, b: number) => String.fromCharCode(...head.slice(a, b));
  if (ascii(0, 4) === '%PDF') return 'pdf';
  if (ascii(0, 4) === 'Rar!') return 'cbr';
  if (ascii(60, 68) === 'BOOKMOBI' || ascii(60, 68) === 'TEXtREAd') return 'mobi';
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // A zip: an EPUB if it has a package file, otherwise a comic if it holds images.
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(blob);
    if (zip.file('META-INF/container.xml') || zip.file('mimetype')) return 'epub';
    if (Object.keys(zip.files).some((n) => /\.(jpe?g|png|gif|webp|avif)$/i.test(n))) return 'cbz';
    return hint === 'epub' ? 'epub' : null;
  }
  const text = ascii(0, Math.min(head.length, 1024)).toLowerCase();
  if (/<html|<!doctype html|<body/.test(text)) return hint === 'txt' ? 'txt' : 'html';
  if (hint === 'txt' || hint === 'html') return hint;
  // Plain text: mostly printable bytes.
  let printable = 0;
  for (const b of head) if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 160) printable++;
  return head.length && printable / head.length > 0.95 ? 'txt' : hint;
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

/** Fill in title, author, cover and so on from the file itself. */
async function describe(meta: BookMeta, blob: Blob) {
  const f = meta.format;
  if (f === 'epub' || f === 'mobi') {
    const book = f === 'epub' ? await parseEpub(blob) : await (await import('./mobi')).parseMobi(blob);
    if (book.title && book.title !== 'Untitled') meta.title = book.title;
    if (book.author && book.author !== 'Unknown author') meta.author = book.author;
    meta.language = book.language;
    if (book.description) meta.description ||= book.description.slice(0, 600);
    if (book.coverBlob && !meta.coverUrl) meta.coverUrl = await thumbnail(book.coverBlob);
    book.dispose();
  } else if (f === 'pdf') {
    const { openPdf } = await import('./reader/pdf');
    const doc = await openPdf(await blob.arrayBuffer());
    const info: any = (await doc.getMetadata().catch(() => null))?.info ?? {};
    if (info.Title?.trim() && meta.source === 'import') meta.title = info.Title.trim();
    if (info.Author?.trim() && meta.author === 'Unknown author') meta.author = info.Author.trim();
    if (!meta.coverUrl) {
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
    }
    doc.close();
  } else if (f === 'cbz' || f === 'cbr') {
    const { openComic, comicCover } = await import('./comic');
    const book = await openComic(blob, f);
    if (!meta.coverUrl) meta.coverUrl = await comicCover(book);
    book.dispose();
  }
}

export async function importFile(file: File): Promise<BookMeta> {
  if (/\.kfx$/i.test(file.name)) throw new Error('KFX Kindle files are DRM-protected and can only be opened in Kindle apps.');
  const hint = formatOf(file.name, file.type);
  const format = await sniffFormat(file, hint);
  if (!format) throw new Error(`${file.name}: unsupported format. Quire opens EPUB, PDF, Kindle (DRM-free MOBI/AZW3), comics (CBZ/CBR), TXT and HTML.`);
  // The same file opened again (say from Downloads) is the same book, with its place kept.
  const fileSig = `${file.name}|${file.size}`;
  const stem = file.name.replace(/\.[^.]+$/, '');
  const sw = storyWeaverMatch(stem);
  const legacyTitle = stem.replace(/_+/g, ' ').trim();
  const all = await db.all<BookMeta>('books');
  const known = all.find((b) => b.hasFile && (b.fileSig === fileSig || (sw && b.id === `sw:${sw.slug}`)))
    // Added before Quire remembered files: same name, same format.
    ?? all.find((b) => b.hasFile && b.source === 'import' && !b.fileSig && b.format === format && (b.title === legacyTitle || b.title === prettyName(stem)));
  if (known) {
    if (!known.fileSig) {
      known.fileSig = fileSig;
      if (known.title === legacyTitle) known.title = sw?.title || prettyName(stem);
      if (sw?.author && known.author === 'Unknown author') known.author = sw.author;
      await db.put('books', known);
    }
    return known;
  }
  const meta: BookMeta = {
    id: sw ? `sw:${sw.slug}` : uid(), title: prettyName(stem) || 'Untitled', author: 'Unknown author', format, addedAt: Date.now(),
    progress: 0, collections: isComic(format) ? ['Comics'] : sw ? ['Kids', 'Indian stories'] : [], source: 'import', hasFile: true, fileSig,
  };
  await describe(meta, file);
  if (sw) {
    // Catalogue details beat whatever the PDF says about itself.
    if (sw.title) meta.title = sw.title;
    if (sw.author) meta.author = sw.author;
    meta.sourceUrl = `https://storyweaver.org.in/en/stories/${sw.slug}`;
    if (sw.cover) {
      try {
        const img = await get(sw.cover, { timeout: 15000 });
        if (img.ok) meta.coverUrl = await thumbnail(await img.blob());
      } catch {
        /* the PDF's first page will do */
      }
    }
  }
  await db.put('files', file, meta.id);
  await db.put('books', meta);
  return meta;
}

/** A book offered by a catalogue (Gutenberg, Standard Ebooks, the Internet Archive…). */
export interface RemoteBook {
  id: string; // stable library id, e.g. "se:jane-austen/emma"
  title: string;
  author: string;
  source: BookMeta['source'];
  format?: Format; // expected format (sniffed again after download)
  description?: string;
  language?: string;
  coverUrl?: string;
  collections?: string[];
  gid?: number;
  sourceUrl?: string;
  /** Downloads the file. */
  fetch(): Promise<Blob>;
}

export async function addRemote(r: RemoteBook): Promise<BookMeta> {
  const existing = await db.get<BookMeta>('books', r.id);
  if (existing?.hasFile) return existing;
  const blob = await r.fetch();
  const format = await sniffFormat(blob, r.format ?? null);
  if (!format) throw new Error('The download was not a book file. The site may be busy; try again in a moment.');
  const meta: BookMeta = {
    id: r.id, title: r.title, author: r.author, format, addedAt: Date.now(), progress: 0, collections: r.collections ?? [],
    source: r.source, gid: r.gid, hasFile: true, description: r.description?.slice(0, 600), language: r.language, sourceUrl: r.sourceUrl,
  };
  // A remote cover image becomes a small local thumbnail, so the shelf works offline.
  if (r.coverUrl) {
    try {
      const img = await get(r.coverUrl, { timeout: 15000 });
      if (img.ok) meta.coverUrl = await thumbnail(await img.blob());
    } catch {
      /* the file's own cover will do */
    }
  }
  await describe(meta, blob);
  meta.title = r.title || meta.title; // catalogue titles are cleaner than file metadata
  if (r.author && r.author !== 'Unknown author') meta.author = r.author;
  await db.put('files', blob, meta.id);
  await db.put('books', meta);
  return meta;
}

/** Download a URL, failing clearly on HTTP errors. */
export async function download(url: string, init?: RequestInit): Promise<Blob> {
  const r = await get(url, { ...init, timeout: 180000 });
  if (!r.ok) throw new Error(`Download failed (HTTP ${r.status}).`);
  return r.blob();
}

/** Project Gutenberg: the illustrated edition first (picture books need it), then the plain one. */
export async function gutenbergFetch(gid: number): Promise<Blob> {
  let last: unknown;
  for (const u of [`https://www.gutenberg.org/cache/epub/${gid}/pg${gid}-images.epub`, `https://www.gutenberg.org/cache/epub/${gid}/pg${gid}.epub`]) {
    try {
      const b = await download(u);
      if (b.size > 1000 && !b.type.includes('text/html')) return b;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`Could not download this book from Project Gutenberg (${String((last as Error)?.message ?? 'no file')}).`);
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
  if (meta.format === 'mobi') return (await import('./mobi')).parseMobi(blob);
  if (meta.format === 'txt') return parseText(blob, meta.title);
  return parseHtml(blob, meta.title);
}

export async function deleteBook(id: string) {
  await db.del('books', id);
  await db.del('files', id);
  for (const a of await db.byBook(id)) await db.del('annotations', a.id);
}

/** "98-rani-s-first-day-at-school" → "Rani's First Day at School". */
export function prettyName(stem: string) {
  let t = stem.replace(/_+/g, ' ').trim();
  if (/^[\d-]*[a-z0-9]+(-[a-z0-9]+)+$/i.test(t)) {
    const small = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'at', 'in', 'on', 'to', 'for', 'with']);
    t = t.replace(/^\d+-/, '').replace(/-s-/g, "'s-").replace(/-s$/, "'s").split('-')
      .map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
  }
  return t;
}

export interface SwSeen { slug: string; title?: string; author?: string; cover?: string }
const SW_SEEN = 'quire.swSeen';
/** Remember a StoryWeaver story the reader went to fetch, so its download can be matched. */
export function rememberStoryWeaver(it: SwSeen) {
  const list: SwSeen[] = JSON.parse(localStorage.getItem(SW_SEEN) || '[]').filter((x: SwSeen) => x.slug !== it.slug);
  list.unshift(it);
  localStorage.setItem(SW_SEEN, JSON.stringify(list.slice(0, 80)));
}
/** StoryWeaver downloads are named "<id>-<slug>.pdf" or "<slug>.epub". */
function storyWeaverMatch(stem: string): SwSeen | null {
  const slug = stem.toLowerCase().replace(/\s*\(\d+\)$/, '').replace(/^\d+-/, '');
  const list: SwSeen[] = JSON.parse(localStorage.getItem(SW_SEEN) || '[]');
  return list.find((x) => x.slug === slug || slug.endsWith(x.slug)) ?? null;
}

/** Imported books named like "98-some-story-slug" get readable titles. */
export async function tidyImportedTitles() {
  for (const b of await db.all<BookMeta>('books')) {
    if (b.source !== 'import' || !/^[\d-]*[a-z0-9]+(-[a-z0-9]+)+$/i.test(b.title)) continue;
    b.title = prettyName(b.title);
    await db.put('books', b);
  }
}
