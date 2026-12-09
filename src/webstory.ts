// Save a web page as an offline book: the page's main text (like a browser's
// reader view), split into chapters at its headings, pictures included. A page
// that lists stories, each linking to its full text on the same site, can bring
// those full stories in too. For personal reading on this device.
import { esc, makeEpub, toXhtml, type EpubChapter } from './epub';
import { get } from './net';

// Elements are built in a detached document so their pictures don't load yet.
const doc = document.implementation.createHTMLDocument('');
const DROP_TAGS = 'script,style,noscript,iframe,form,nav,footer,header,button,svg,ins,select,input,textarea,amp-ad,amp-analytics,amp-sidebar,amp-social-share,i-amphtml-sizer,template,object,embed,video,audio';
const DROP_CLASS = /(share|social|related|comment|advert|(^|[-_\s])ads?([-_\s]|$)|newsletter|subscribe|sidebar|breadcrumb|author-box|jp-relatedposts|sharedaddy|wp-block-buttons|post-navigation|nav-links|tags-links|cat-links|entry-meta|widget|popup|cookie|banner|toc_container|ez-toc|buycard|nextin|setrail|yarpp|crp_related)/i;
// Side boxes are dropped, except those that belong to the story (a moral, a note).
const KEEP_ASIDE = /moral|lesson|note|callout|pull-?quote/i;
const KEEP = new Set(['ASIDE', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'IMG', 'FIGURE', 'FIGCAPTION', 'EM', 'I', 'STRONG', 'B', 'BR', 'HR', 'PRE', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'SUP', 'SUB', 'SPAN', 'DIV', 'A', 'SECTION', 'ARTICLE']);

async function fetchDoc(url: string): Promise<Document> {
  const r = await get(url, { timeout: 45000 });
  if (!r.ok) throw new Error(`The page answered HTTP ${r.status}.`);
  return new DOMParser().parseFromString(await r.text(), 'text/html');
}

const meta = (d: Document, ...names: string[]) => {
  for (const n of names) {
    const v = d.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute('content')?.trim();
    if (v) return v;
  }
  return '';
};

/** The element holding the page's main text. */
function mainOf(d: Document): Element {
  for (const sel of ['[itemprop="articleBody"]', '.amp-wp-article-content', '.entry-content', '.post-content', '.article-content', '.article-body', '.story-content', 'article', 'main', '[role="main"]']) {
    const el = d.querySelector(sel);
    if (el && (el.textContent || '').trim().length > 400) return el;
  }
  // Otherwise: the block whose own paragraphs hold the most text.
  let best: Element = d.body;
  let score = 0;
  for (const el of Array.from(d.body.querySelectorAll('div,section'))) {
    const s = Array.from(el.children).filter((c) => c.tagName === 'P').reduce((n, p) => n + (p.textContent || '').trim().length, 0);
    if (s > score) (score = s), (best = el);
  }
  return best;
}

/** A cleaned copy of the main text, with absolute image URLs. */
function clean(root: Element, base: string): HTMLElement {
  const out = doc.createElement('div');
  const walk = (src: Element, dst: Element) => {
    for (const n of Array.from(src.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) {
        dst.appendChild(doc.createTextNode(n.textContent || ''));
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const el = n as Element;
      const tag = el.tagName.toUpperCase();
      if (tag === 'ASIDE' && !KEEP_ASIDE.test(el.getAttribute('class') || '')) continue;
      if (el.matches(DROP_TAGS) || DROP_CLASS.test(`${el.getAttribute('class') || ''} ${el.id}`) || el.getAttribute('aria-hidden') === 'true') continue;
      if (tag === 'IMG' || tag === 'AMP-IMG') {
        const src = el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.getAttribute('src') || '';
        if (!src || src.startsWith('data:')) continue;
        try {
          const img = doc.createElement('img');
          img.setAttribute('src', new URL(src, base).href);
          img.setAttribute('alt', el.getAttribute('alt') || '');
          dst.appendChild(img);
        } catch {
          /* bad URL */
        }
        continue;
      }
      if (tag === 'PICTURE') {
        const i = el.querySelector('img');
        if (i) walk({ childNodes: [i] } as unknown as Element, dst);
        continue;
      }
      if (!KEEP.has(tag)) {
        walk(el, dst); // unknown wrapper: keep its contents
        continue;
      }
      // Links become plain text, except we remember where they went (for following stories).
      const copy = doc.createElement(tag === 'A' || tag === 'SPAN' || tag === 'SECTION' || tag === 'ARTICLE' ? (tag === 'A' ? 'span' : 'div') : tag.toLowerCase());
      if (tag === 'A') {
        const href = el.getAttribute('href');
        if (href) try { copy.setAttribute('data-href', new URL(href, base).href); } catch { /* ignore */ }
      }
      walk(el, copy);
      // Drop empty blocks.
      if (copy.tagName !== 'BR' && copy.tagName !== 'HR' && !copy.querySelector('img') && !(copy.textContent || '').trim()) continue;
      dst.appendChild(copy);
    }
  };
  walk(root, out);
  return out;
}

// Site furniture that follows a story: "End of story", "Read more…", "Next in…".
const END = /^\s*(end of (the )?story|the end)\s*[.!]?\s*$/i;
const PLUG = /^\s*(read more|did you (like|enjoy)|next in|previous( post)?|you may also|also read|related|share this|like this|click here|subscribe|follow us|tags?:|filed under|\d+\s*min( read)?)\b/i;
function trimTail(nodes: Node[]): Node[] {
  const box = doc.createElement('div');
  box.append(...nodes);
  // Cut at the first "End of story" (however deeply it is nested) and everything after it.
  const end = Array.from(box.querySelectorAll('*')).find((e) => END.test(e.textContent || '') && !Array.from(e.children).some((c) => END.test(c.textContent || '')));
  if (end) {
    for (let e: Node = end; e !== box; e = e.parentNode!) while (e.nextSibling) e.nextSibling.remove();
    end.remove();
  }
  // Then trailing plugs ("Read more…", "Next in…").
  const lastBlock = (): Element | null => {
    let e: Element | null = box.lastElementChild;
    while (e && e.children.length === 1 && e.firstElementChild && !(e.textContent || '').trim().replace((e.firstElementChild.textContent || '').trim(), '')) e = e.firstElementChild;
    return e;
  };
  for (let guard = 0; guard < 12; guard++) {
    const last = lastBlock();
    if (!last) break;
    const t = (last.textContent || '').trim();
    if ((!t && !last.querySelector('img') && last.tagName !== 'IMG') || (t.length < 240 && PLUG.test(t))) last.remove();
    else break;
  }
  return Array.from(box.childNodes);
}

interface Section { title: string; nodes: Node[]; link?: string }

/** Split at the heading level that repeats most (the story titles in a list page). */
function sections(body: HTMLElement): { intro: Node[]; parts: Section[] } {
  const counts = new Map<string, number>();
  for (const hEl of Array.from(body.querySelectorAll('h2,h3,h4,h5,h6'))) counts.set(hEl.tagName, (counts.get(hEl.tagName) ?? 0) + 1);
  const level = [...counts].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const intro: Node[] = [];
  const parts: Section[] = [];
  // Headings may be nested in wrappers: flatten the top level first.
  const flat: Node[] = [];
  const pull = (el: Element) => {
    for (const n of Array.from(el.childNodes)) {
      if (n instanceof HTMLElement && n.tagName === 'DIV' && level && n.querySelector(level)) pull(n);
      else flat.push(n);
    }
  };
  pull(body);
  for (const n of flat) {
    if (level && n instanceof HTMLElement && n.tagName === level && (n.textContent || '').trim()) {
      const link = n.querySelector('[data-href]')?.getAttribute('data-href') || undefined;
      parts.push({ title: (n.textContent || '').replace(/\s+/g, ' ').trim(), nodes: [], link });
    } else if (parts.length) parts[parts.length - 1].nodes.push(n);
    else intro.push(n);
  }
  return { intro, parts };
}

const sameSite = (a: string, b: string) => {
  try {
    return new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
  } catch {
    return false;
  }
};

export interface WebBook { blob: Blob; title: string; author: string }

/**
 * Build an EPUB from a page. `follow`: for a page listing stories, fetch each
 * story's own page (same site, up to `max`) for its full text.
 */
export async function webPageBook(url: string, opts: { follow?: boolean; max?: number; progress?: (done: number, total: number) => void } = {}): Promise<WebBook> {
  let d = await fetchDoc(url);
  const title = meta(d, 'og:title', 'twitter:title') || d.querySelector('h1')?.textContent?.trim() || d.title || 'Saved page';
  const site = meta(d, 'og:site_name') || new URL(url).hostname.replace(/^www\./, '');
  const author = meta(d, 'author', 'article:author') && !/^https?:/.test(meta(d, 'author', 'article:author')) ? meta(d, 'author', 'article:author') : site;
  const lang = (d.documentElement.lang || 'en').split('-')[0];
  const description = meta(d, 'og:description', 'description');
  const coverUrl = meta(d, 'og:image');
  const body = clean(mainOf(d), url);
  // The page title often repeats as the first heading.
  body.querySelector('h1')?.remove();
  const { intro, parts } = sections(body);

  // A list page: each part is a summary with a link to its full story.
  const max = opts.max ?? 60;
  if (opts.follow && parts.length >= 3) {
    const targets = parts.map((p) => {
      const link = p.link ?? p.nodes.flatMap((n) => (n instanceof HTMLElement ? Array.from(n.querySelectorAll('[data-href]')) : [])).map((a) => a.getAttribute('data-href')!).find((h) => sameSite(h, url) && h !== url);
      return link && sameSite(link, url) ? link : undefined;
    });
    let done = 0;
    const total = Math.min(max, targets.filter(Boolean).length);
    const queue = targets.map((t, i) => [t, i] as const).filter(([t]) => t).slice(0, max);
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const [t, i] = job;
        try {
          const sd = await fetchDoc(t!);
          const sb = clean(mainOf(sd), t!);
          sb.querySelector('h1')?.remove();
          if ((sb.textContent || '').trim().length > 300) parts[i].nodes = trimTail(Array.from(sb.childNodes));
        } catch {
          /* keep the summary */
        }
        opts.progress?.(++done, total);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  // Pictures go into the book so it reads offline.
  const images = new Map<string, { data: ArrayBuffer; type: string }>();
  const byUrl = new Map<string, string>();
  const allImgs = [body, ...parts.flatMap((p) => p.nodes)].flatMap((n) => (n instanceof HTMLElement ? (n.tagName === 'IMG' ? [n] : Array.from(n.querySelectorAll('img'))) : []));
  const urls = [...new Set([coverUrl, ...allImgs.map((i) => i.getAttribute('src')!)].filter(Boolean))].slice(0, 120);
  for (let i = 0; i < urls.length; i += 6) {
    await Promise.all(urls.slice(i, i + 6).map(async (u) => {
      try {
        const r = await get(u, { timeout: 30000 });
        const type = (r.headers.get('content-type') || '').split(';')[0];
        if (!r.ok || !/^image\/(jpeg|png|gif|webp)$/.test(type)) return;
        const name = `img/${images.size + 1}.${type.split('/')[1].replace('jpeg', 'jpg')}`;
        images.set(name, { data: await r.arrayBuffer(), type });
        byUrl.set(u, name);
      } catch {
        /* skip the picture */
      }
    }));
  }
  const fix = (el: HTMLElement) => {
    for (const img of Array.from(el.querySelectorAll('img'))) {
      const name = byUrl.get(img.getAttribute('src') || '');
      if (name) img.setAttribute('src', name);
      else img.remove();
    }
    for (const a of Array.from(el.querySelectorAll('[data-href]'))) a.removeAttribute('data-href');
  };
  const render = (title: string, nodes: Node[], heading = true) => {
    const holder = doc.createElement('div');
    if (heading) holder.appendChild(Object.assign(doc.createElement('h2'), { textContent: title }));
    for (const n of nodes) holder.appendChild(n);
    fix(holder);
    return { title, body: toXhtml(holder) } satisfies EpubChapter;
  };

  const coverName = coverUrl ? byUrl.get(coverUrl) : undefined;
  const chapters: EpubChapter[] = [];
  const introNodes = [...(coverName ? [Object.assign(doc.createElement('img'), { src: coverName })] : []), ...intro];
  // The intro opens the book under the page title.
  if (introNodes.some((n) => (n.textContent || '').trim() || (n as Element).tagName === 'IMG')) chapters.push(render(title, introNodes));
  for (const p of parts) chapters.push(render(p.title, p.nodes));
  if (!chapters.length) throw new Error('Couldn’t find any text on that page.');
  chapters.push({ title: 'Source', body: `<h2>Source</h2><p>Saved from ${esc(site)} for personal reading.</p><p>${esc(url)}</p>` });

  const blob = await makeEpub({ id: `web-${url}`, title, author, lang, description, source: url, chapters, images, cover: coverName });
  return { blob, title, author };
}
