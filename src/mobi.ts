// DRM-free Kindle files (MOBI, AZW, AZW3/KF8), converted into the same
// reflowable model as EPUB. Parsing is done by foliate-js; the content then
// goes through the same allow-list sanitiser as every other book.
// Files with DRM cannot be opened: they are encrypted, and Quire does not
// remove DRM.
import { finish, idPrefix, offsetOfNode, sanitize, type Chapter, type ReflowBook, type TocItem } from './formats';

export async function parseMobi(blob: Blob): Promise<ReflowBook & { coverBlob?: Blob }> {
  // @ts-ignore foliate-js ships plain JS
  const [{ MOBI }, { unzlibSync }] = await Promise.all([import('foliate-js/mobi.js'), import('fflate')]);
  let book: any;
  try {
    book = await new MOBI({ unzlib: unzlibSync }).open(blob);
  } catch (e) {
    throw new Error(`This Kindle file could not be read (${(e as Error).message}).`);
  }
  if (book.mobi?.headers?.palmdoc?.encryption) throw new Error('This Kindle book is DRM-protected. Only DRM-free Kindle files can be opened outside Kindle apps.');

  // Load every section as a document.
  const docs: (Document | null)[] = [];
  const parser = new DOMParser();
  for (const s of book.sections as any[]) {
    if (!s.load) {
      docs.push(null);
      continue;
    }
    const url: string = await s.load();
    const text = await (await fetch(url)).text();
    let doc = parser.parseFromString(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = parser.parseFromString(text, 'text/html');
    docs.push(doc);
  }

  // Internal links and the table of contents point at positions inside
  // sections; give each target element an id and rewrite links to it.
  let anchorN = 0;
  const idFor = (el: Element) => {
    if (!el.id) el.id = `qa${++anchorN}`;
    return el.id;
  };
  const resolve = async (href: string): Promise<{ index: number; id?: string } | null> => {
    try {
      const r = await book.resolveHref(href);
      if (!r || r.index < 0 || !docs[r.index]) return null;
      const el = r.anchor?.(docs[r.index]!);
      return { index: r.index, id: el && el instanceof Element ? idFor(el) : undefined };
    } catch {
      return null;
    }
  };
  for (const doc of docs) {
    if (!doc) continue;
    for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
      const href = a.getAttribute('href')!;
      if (/^(filepos|kindle):/i.test(href)) {
        const t = await resolve(href);
        if (t) a.setAttribute('href', `sec${t.index}.html${t.id ? '#' + t.id : ''}`);
        else a.removeAttribute('href');
      }
    }
  }
  type RawToc = { label: string; href: string; subitems?: RawToc[] };
  const tocTargets = new Map<RawToc, { index: number; id?: string } | null>();
  const collect = async (items: RawToc[] | undefined) => {
    for (const it of items ?? []) {
      tocTargets.set(it, await resolve(it.href));
      await collect(it.subitems);
    }
  };
  await collect(book.toc);

  // Sanitise into chapters.
  const chapters: Chapter[] = [];
  const hrefIndex = new Map<string, number>();
  const chapterOf = new Map<number, number>();
  docs.forEach((doc, i) => {
    if (!doc) return;
    const body = doc.getElementsByTagName('body')[0] ?? doc.documentElement;
    const node = document.createElement('div');
    node.className = 'chapter';
    sanitize(body, { path: `sec${i}.html`, images: new Map(), blobs: true }, node);
    const text = node.textContent ?? '';
    if (!text.trim() && !node.querySelector('img')) return;
    chapterOf.set(i, chapters.length);
    hrefIndex.set(`sec${i}.html`, chapters.length);
    chapters.push({ href: `sec${i}.html`, node, text, start: 0 });
  });
  if (!chapters.length) throw new Error('This Kindle file has no readable text.');

  const toc: TocItem[] = [];
  const build = (items: RawToc[] | undefined, depth: number, into: TocItem[]) => {
    for (const it of items ?? []) {
      const t = tocTargets.get(it);
      const chapter = t ? chapterOf.get(t.index) : undefined;
      if (chapter === undefined) {
        build(it.subitems, depth, into);
        continue;
      }
      let offset = 0;
      if (t!.id) {
        const el = chapters[chapter].node.querySelector('#' + CSS.escape(idPrefix + t!.id));
        if (el) offset = offsetOfNode(chapters[chapter].node, el);
      }
      const item: TocItem = { label: (it.label || 'Untitled').replace(/\s+/g, ' ').trim(), chapter, frag: t!.id, offset, depth, children: [] };
      into.push(item);
      build(it.subitems, depth + 1, item.children);
    }
  };
  build(book.toc, 0, toc);

  const md = book.metadata ?? {};
  const author = Array.isArray(md.author) ? md.author.filter(Boolean).join(', ') : md.author;
  let coverBlob: Blob | undefined;
  try {
    coverBlob = await book.getCover?.();
  } catch {
    /* no cover */
  }
  return finish({
    title: md.title || 'Untitled',
    author: author || 'Unknown author',
    language: md.language || 'en',
    description: String(md.description || '').replace(/<[^>]+>/g, ''),
    coverBlob,
    chapters,
    toc,
    hrefIndex,
    // Images stay referenced as blob: URLs owned by the parser.
    dispose: () => book.destroy?.(),
  });
}
