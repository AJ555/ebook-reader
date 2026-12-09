// Parsers that turn EPUB / TXT / HTML files into a common reflowable model.
// Book HTML is rebuilt element by element from an allow-list, so scripts,
// handlers, iframes and remote resources never reach the page.
import JSZip from 'jszip';

export interface Chapter {
  href: string;
  node: HTMLElement; // sanitized content, cloned for rendering
  text: string; // node.textContent, used for offsets & search
  start: number; // global char offset of the chapter
}

export interface TocItem {
  label: string;
  chapter: number;
  frag?: string;
  offset: number; // char offset of the target inside the chapter
  depth: number;
  children: TocItem[];
}

export interface ReflowBook {
  kind: 'reflow';
  title: string;
  author: string;
  language: string;
  description: string;
  coverBlob?: Blob;
  chapters: Chapter[];
  toc: TocItem[];
  flatToc: TocItem[];
  totalChars: number;
  hrefIndex: Map<string, number>;
  dispose(): void;
}

const ALLOWED = new Set(
  'p div span a em i b strong u s strike del ins sub sup small big br hr h1 h2 h3 h4 h5 h6 blockquote pre code ul ol li dl dt dd table thead tbody tfoot tr td th caption col colgroup img figure figcaption section article aside header footer main abbr cite q dfn mark ruby rt rp time var kbd samp center tt'.split(' '),
);
const DROP = new Set('script style link meta title head iframe object embed form input button select textarea audio video canvas noscript template base'.split(' '));
const RENAME: Record<string, string> = { center: 'div', tt: 'code', strike: 's', big: 'span' };
const KEEP_STYLE = ['text-align', 'font-style', 'font-weight', 'font-variant', 'text-indent', 'margin-left', 'padding-left'];

export const idPrefix = 'q-';

function resolvePath(base: string, rel: string) {
  try {
    const u = new URL(rel, 'http://book/' + base);
    return decodeURIComponent(u.pathname.slice(1)) + (u.hash ? u.hash : '');
  } catch {
    return rel;
  }
}

function splitHref(href: string): [string, string | undefined] {
  const i = href.indexOf('#');
  return i < 0 ? [href, undefined] : [href.slice(0, i), decodeURIComponent(href.slice(i + 1))];
}

function cleanStyle(style: string | null) {
  if (!style) return '';
  const out: string[] = [];
  for (const decl of style.split(';')) {
    const [k, ...rest] = decl.split(':');
    const prop = k?.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (!prop || !val || /url\(|expression|javascript/i.test(val)) continue;
    if (KEEP_STYLE.includes(prop)) {
      // Keep indents modest so they survive small screens.
      if ((prop === 'margin-left' || prop === 'padding-left' || prop === 'text-indent') && /(\d+)(px|em)/.test(val)) {
        const m = val.match(/(-?[\d.]+)(px|em|%)/);
        if (m) {
          const em = m[2] === 'px' ? +m[1] / 16 : m[2] === '%' ? +m[1] / 10 : +m[1];
          out.push(`${prop}:${Math.max(-3, Math.min(em, 4)).toFixed(2)}em`);
        }
        continue;
      }
      out.push(`${prop}:${val}`);
    }
  }
  return out.join(';');
}

export interface SanitizeCtx {
  path: string; // path of the chapter file inside the archive
  images: Map<string, string>; // archive path -> object URL
  blobs?: boolean; // also keep images that are already blob: URLs (MOBI)
}

const OPS = 'http://www.idpf.org/2007/ops';

export function sanitize(src: Node, ctx: SanitizeCtx, out: Node) {
  for (const child of Array.from(src.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      out.appendChild(document.createTextNode(child.nodeValue ?? ''));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const tag = el.localName.toLowerCase();
    if (DROP.has(tag)) continue;

    if (tag === 'svg') {
      // Cover pages often wrap a single <image> in SVG.
      const img = el.querySelector('image');
      const href = img?.getAttribute('href') || img?.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      if (href) {
        const url = ctx.images.get(splitHref(resolvePath(ctx.path, href))[0]);
        if (url) out.appendChild(Object.assign(document.createElement('img'), { src: url, alt: '' }));
      }
      continue;
    }

    if (!ALLOWED.has(tag)) {
      sanitize(el, ctx, out); // unwrap unknown elements, keep their text
      continue;
    }

    const node = document.createElement(RENAME[tag] ?? tag);
    if (tag === 'center') node.style.textAlign = 'center';
    const id = el.getAttribute('id') || (tag === 'a' ? el.getAttribute('name') : null);
    if (id) node.id = idPrefix + id;
    const cls = el.getAttribute('class');
    if (cls) node.className = cls.split(/\s+/).filter(Boolean).map((c) => 'x-' + c.replace(/[^\w-]/g, '')).join(' ');
    const style = cleanStyle(el.getAttribute('style'));
    if (style) node.setAttribute('style', style + (node.getAttribute('style') ? ';' + node.getAttribute('style') : ''));
    // Footnote semantics (EPUB 3 epub:type), used for footnote pop-ups.
    const et = el.getAttribute('epub:type') || el.getAttributeNS(OPS, 'type');
    if (et) node.setAttribute('data-type', et);
    for (const a of ['lang', 'dir', 'colspan', 'rowspan', 'alt', 'title']) {
      const v = el.getAttribute(a) ?? (a === 'lang' ? el.getAttribute('xml:lang') : null);
      if (v) node.setAttribute(a, v);
    }

    if (tag === 'img') {
      const s = el.getAttribute('src');
      const url = s && ctx.blobs && s.startsWith('blob:') ? s : s ? ctx.images.get(splitHref(resolvePath(ctx.path, s))[0]) : undefined;
      if (!url) continue; // never load remote images
      (node as HTMLImageElement).src = url;
      node.setAttribute('loading', 'eager');
    }

    if (tag === 'a') {
      const href = el.getAttribute('href');
      if (href) {
        if (/^(https?:|mailto:)/i.test(href)) {
          node.setAttribute('data-external', href);
        } else if (!/^[a-z]+:/i.test(href)) {
          node.setAttribute('data-href', resolvePath(ctx.path, href));
        }
        node.setAttribute('role', 'link');
        node.setAttribute('tabindex', '0');
      }
    }

    sanitize(el, ctx, node);
    out.appendChild(node);
  }
}

function parseXml(text: string, type: DOMParserSupportedType = 'application/xhtml+xml') {
  const doc = new DOMParser().parseFromString(text, type);
  if (doc.getElementsByTagName('parsererror').length && type !== 'text/html') {
    return new DOMParser().parseFromString(text, 'text/html');
  }
  return doc;
}

/** Text offset of the start of `target` within `root` (counting all text nodes). */
export function offsetOfNode(root: Node, target: Node): number {
  let off = 0;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) {
    if (target.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING || target.contains(n)) break;
    off += n.nodeValue!.length;
  }
  return off;
}

export function finish(partial: Omit<ReflowBook, 'kind' | 'flatToc' | 'totalChars' | 'hrefIndex'> & { hrefIndex?: Map<string, number> }): ReflowBook {
  let total = 0;
  for (const c of partial.chapters) {
    c.start = total;
    total += c.text.length;
  }
  const flat: TocItem[] = [];
  const walk = (items: TocItem[]) => items.forEach((t) => (flat.push(t), walk(t.children)));
  walk(partial.toc);
  if (!flat.length) {
    // No table of contents: synthesise one from chapter headings.
    partial.chapters.forEach((c, i) => {
      const hd = c.node.querySelector('h1,h2,h3');
      const label = (hd?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (label) {
        const t: TocItem = { label, chapter: i, offset: hd ? offsetOfNode(c.node, hd) : 0, depth: 0, children: [] };
        partial.toc.push(t);
        flat.push(t);
      }
    });
  }
  flat.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset);
  return { kind: 'reflow', flatToc: flat, totalChars: total, hrefIndex: partial.hrefIndex ?? new Map(), ...partial };
}

// ---------------------------------------------------------------- EPUB

export async function parseEpub(data: Blob | ArrayBuffer): Promise<ReflowBook> {
  const zip = await JSZip.loadAsync(data);
  const read = (p: string) => {
    const f = zip.file(p) ?? zip.file(decodeURIComponent(p));
    if (!f) throw new Error(`Missing file in EPUB: ${p}`);
    return f;
  };
  const container = parseXml(await read('META-INF/container.xml').async('string'), 'application/xml');
  const opfPath = container.getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new Error('Not a valid EPUB (no package file).');
  const opf = parseXml(await read(opfPath).async('string'), 'application/xml');

  const md = (name: string) => opf.getElementsByTagNameNS('*', name)[0]?.textContent?.trim() ?? '';
  const title = md('title') || 'Untitled';
  const author = md('creator') || 'Unknown author';
  const language = md('language') || 'en';
  const description = md('description').replace(/<[^>]+>/g, '');

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const it of Array.from(opf.getElementsByTagNameNS('*', 'item'))) {
    manifest.set(it.getAttribute('id')!, {
      href: resolvePath(opfPath, it.getAttribute('href') || ''),
      type: it.getAttribute('media-type') || '',
      props: it.getAttribute('properties') || '',
    });
  }

  // Images become object URLs up front.
  const images = new Map<string, string>();
  const urls: string[] = [];
  let coverBlob: Blob | undefined;
  const coverId = Array.from(opf.getElementsByTagNameNS('*', 'meta')).find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  for (const [id, it] of manifest) {
    if (!it.type.startsWith('image/')) continue;
    const f = zip.file(it.href);
    if (!f) continue;
    const blob = new Blob([await f.async('arraybuffer')], { type: it.type });
    const url = URL.createObjectURL(blob);
    images.set(it.href, url);
    urls.push(url);
    if (id === coverId || it.props.includes('cover-image')) coverBlob = blob;
  }

  const chapters: Chapter[] = [];
  const hrefIndex = new Map<string, number>();
  for (const ref of Array.from(opf.getElementsByTagNameNS('*', 'itemref'))) {
    const it = manifest.get(ref.getAttribute('idref') || '');
    if (!it || !/x?html/.test(it.type)) continue;
    const f = zip.file(it.href);
    if (!f) continue;
    const doc = parseXml(await f.async('string'));
    const body = doc.getElementsByTagName('body')[0] ?? doc.documentElement;
    const node = document.createElement('div');
    node.className = 'chapter';
    sanitize(body, { path: it.href, images }, node);
    const text = node.textContent ?? '';
    // Skip spine items that contain neither text nor images.
    if (!text.trim() && !node.querySelector('img')) continue;
    hrefIndex.set(it.href, chapters.length);
    chapters.push({ href: it.href, node, text, start: 0 });
  }
  if (!chapters.length) throw new Error('This EPUB has no readable chapters.');

  // Table of contents: EPUB 3 nav document, else NCX.
  const toc: TocItem[] = [];
  const target = (href: string, depth: number, label: string): TocItem | null => {
    const [path, frag] = splitHref(href);
    const chapter = hrefIndex.get(path);
    if (chapter === undefined) return null;
    let offset = 0;
    if (frag) {
      const el = chapters[chapter].node.querySelector('#' + CSS.escape(idPrefix + frag));
      if (el) offset = offsetOfNode(chapters[chapter].node, el);
    }
    return { label: label.replace(/\s+/g, ' ').trim() || 'Untitled', chapter, frag, offset, depth, children: [] };
  };

  const navItem = [...manifest.values()].find((m) => m.props.split(/\s+/).includes('nav'));
  if (navItem && zip.file(navItem.href)) {
    const nav = parseXml(await zip.file(navItem.href)!.async('string'));
    const navs = Array.from(nav.getElementsByTagName('nav'));
    const tocNav = navs.find((n) => (n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '').includes('toc')) ?? navs[0];
    const walkOl = (ol: Element | null, depth: number, into: TocItem[]) => {
      if (!ol) return;
      for (const li of Array.from(ol.children).filter((c) => c.localName === 'li')) {
        const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
        const href = a?.getAttribute('href');
        const t = href ? target(resolvePath(navItem.href, href), depth, a!.textContent || '') : null;
        const sub = Array.from(li.children).find((c) => c.localName === 'ol') ?? null;
        if (t) {
          into.push(t);
          walkOl(sub, depth + 1, t.children);
        } else walkOl(sub, depth, into);
      }
    };
    walkOl(tocNav ? Array.from(tocNav.getElementsByTagName('ol'))[0] : null, 0, toc);
  }
  if (!toc.length) {
    const spine = opf.getElementsByTagNameNS('*', 'spine')[0];
    const ncxItem = manifest.get(spine?.getAttribute('toc') || '') ?? [...manifest.values()].find((m) => m.type.includes('dtbncx'));
    if (ncxItem && zip.file(ncxItem.href)) {
      const ncx = parseXml(await zip.file(ncxItem.href)!.async('string'), 'application/xml');
      const walk = (parent: Element, depth: number, into: TocItem[]) => {
        for (const np of Array.from(parent.children).filter((c) => c.localName === 'navPoint')) {
          const label = np.getElementsByTagNameNS('*', 'text')[0]?.textContent || '';
          const src = np.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src');
          const t = src ? target(resolvePath(ncxItem.href, src), depth, label) : null;
          if (t) {
            into.push(t);
            walk(np, depth + 1, t.children);
          } else walk(np, depth, into);
        }
      };
      const navMap = ncx.getElementsByTagNameNS('*', 'navMap')[0];
      if (navMap) walk(navMap, 0, toc);
    }
  }

  return finish({ title, author, language, description, coverBlob, chapters, toc, hrefIndex, dispose: () => urls.forEach(URL.revokeObjectURL) });
}

// ---------------------------------------------------------------- TXT / HTML

const HEADING = /^\s*(chapter|book|part|act|canto|letter|section|prologue|epilogue)\b[\s.:]*([0-9ivxlcdm]+|[a-z]+(-[a-z]+)?)?\b[^\n]{0,60}$/i;

export async function parseText(blob: Blob, name: string): Promise<ReflowBook> {
  let text = await blob.text();
  text = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const hasBlankLines = (text.match(/\n\s*\n/g) || []).length > 10;
  const paras = hasBlankLines ? text.split(/\n\s*\n/) : text.split('\n');
  const chapters: Chapter[] = [];
  let node = document.createElement('div');
  node.className = 'chapter';
  const flush = () => {
    if ((node.textContent || '').trim()) chapters.push({ href: `c${chapters.length}`, node, text: node.textContent || '', start: 0 });
    node = document.createElement('div');
    node.className = 'chapter';
  };
  for (const raw of paras) {
    const p = raw.replace(/\s*\n\s*/g, ' ').trim();
    if (!p) continue;
    if (HEADING.test(p) && p.length < 70) {
      if ((node.textContent || '').length > 2000) flush();
      node.appendChild(Object.assign(document.createElement('h2'), { textContent: p }));
    } else {
      node.appendChild(Object.assign(document.createElement('p'), { textContent: p }));
    }
    // Keep chapters a manageable size even without headings.
    if ((node.textContent || '').length > 60000) flush();
  }
  flush();
  if (!chapters.length) throw new Error('The file is empty.');
  return finish({ title: name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), author: 'Unknown author', language: 'en', description: '', chapters, toc: [], dispose() {} });
}

export async function parseHtml(blob: Blob, name: string): Promise<ReflowBook> {
  const doc = parseXml(await blob.text(), 'text/html');
  const node = document.createElement('div');
  node.className = 'chapter';
  sanitize(doc.body, { path: '', images: new Map() }, node);
  const title = doc.title || name.replace(/\.[^.]+$/, '');
  return finish({ title, author: 'Unknown author', language: doc.documentElement.lang || 'en', description: '', chapters: [{ href: 'index', node, text: node.textContent || '', start: 0 }], toc: [], dispose() {} });
}

/** Scale an image blob down into a small JPEG data URL for the library grid. */
export async function thumbnail(blob: Blob, width = 320): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, width / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return undefined;
  }
}
