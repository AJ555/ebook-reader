// Discover: browse free catalogues and add books to the library.
import { addRemote, allBooks, importFile, rememberStoryWeaver } from './books';
import { cover } from './covers';
import { db, type BookMeta } from './db';
import { native } from './net';
import { SOURCES, SW_LANGS, addOpdsCatalog, linkItem, opdsCatalogs, opdsFeed, removeOpdsCatalog, type Item, type OpdsFeed, type Page, type Source } from './sources';
import { landscape } from './art';
import { GS_LANGS, gsLang, setGsLang } from './storybooks';
import { h, icon, sheet, toast } from './ui';

type PageFn = (route: 'discover', ...content: (Node | null)[]) => void;

const TABS: { id: string; label: string; icon: string }[] = [
  { id: 'gutenberg', label: 'Classics', icon: 'book' },
  { id: 'standard', label: 'Standard Ebooks', icon: 'sparkle' },
  { id: 'iacl', label: 'Kids’ library', icon: 'smile' },
  { id: 'storyweaver', label: 'Indian stories', icon: 'globe' },
  { id: 'storybooks', label: 'Picture books', icon: 'smile' },
  { id: 'comics', label: 'Comics', icon: 'image' },
  { id: 'wikisource', label: 'Wikisource', icon: 'quote' },
  { id: 'opds', label: 'Catalogues', icon: 'library' },
  { id: 'link', label: 'From a link', icon: 'link' },
];

// Each catalogue gets its own landscape on its banner.
const ART: Record<string, number> = { gutenberg: 0, standard: 5, iacl: 2, storyweaver: 4, storybooks: 1, comics: 3, wikisource: 6 };

let tab = localStorage.getItem('quire.discoverTab') || 'gutenberg';
const shelfOf: Record<string, string> = {};
const queryOf: Record<string, string> = {};

export async function discoverView(page: PageFn, open: (b: BookMeta) => void) {
  // "More by this author" from the end of a book.
  const want = localStorage.getItem('quire.discoverSearch');
  if (want) {
    localStorage.removeItem('quire.discoverSearch');
    tab = 'gutenberg';
    queryOf.gutenberg = want;
  }
  const body = h('div', { class: 'discover-body' });
  const tabs = h('div', { class: 'source-tabs', role: 'tablist' });
  const renderTabs = () =>
    tabs.replaceChildren(...TABS.map((t) => h('button', { class: `source-tab ${tab === t.id ? 'on' : ''}`, role: 'tab', 'aria-selected': String(tab === t.id), onclick: () => select(t.id) }, icon(t.icon, 16), t.label)));
  const select = (id: string) => {
    tab = id;
    localStorage.setItem('quire.discoverTab', id);
    renderTabs();
    tabs.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    render();
  };
  const render = () => {
    const src = SOURCES.find((s) => s.id === tab);
    if (src) sourceView(src, body, open);
    else if (tab === 'opds') opdsView(body, open);
    else linkView(body, open);
  };

  renderTabs();
  page('discover',
    h('section', { class: 'page-head' },
      h('div', { class: 'masthead' }, h('span', null, 'Quire'), h('i', null, '/'), h('span', null, 'Discover')),
      h('h1', null, 'Free books, forever', h('span', { class: 'accent-dot' }, '.')),
      h('p', { class: 'lede' }, 'Classics, children’s stories and comics from public libraries and the public domain. Everything here is free to download and keep.'),
    ),
    tabs,
    body,
    h('aside', { class: 'kindle-note' },
      h('h3', null, 'About Kindle and Amar Chitra Katha'),
      h('p', null, 'Books bought on Amazon are DRM-protected and only open in Kindle apps; DRM-free Kindle files (MOBI, AZW3) open in Quire. Amar Chitra Katha and Tinkle comics are still under copyright and sold through their own apps, so Quire can’t include them — for Indian stories, StoryWeaver, the Children’s Library and Project Gutenberg have thousands of free, legal ones.'),
    ),
  );
  render();
  requestAnimationFrame(() => tabs.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }));
}

// ---------------------------------------------------------------- one catalogue

function sourceView(src: Source, body: HTMLElement, open: (b: BookMeta) => void) {
  const results = h('div', { class: 'grid discover-grid' });
  const more = h('div', { class: 'more-row' });
  let shelf = shelfOf[src.id] ?? src.shelves[0].id;
  let q = queryOf[src.id] ?? '';

  const input = h('input', { type: 'search', class: 'input big', placeholder: `Search ${src.name}`, value: q, enterkeyhint: 'search' }) as HTMLInputElement;
  const form = src.searchable
    ? h('form', { class: 'discover-search', onsubmit: (e: Event) => { e.preventDefault(); q = queryOf[src.id] = input.value.trim(); load(); input.blur(); } }, icon('search'), input)
    : null;
  const chips = h('div', { class: 'chips shelf-chips' });
  const renderChips = () => chips.replaceChildren(...src.shelves.map((s) =>
    h('button', { class: `chip ${!q && shelf === s.id ? 'on' : ''}`, onclick: () => { shelf = shelfOf[src.id] = s.id; q = queryOf[src.id] = ''; input.value = ''; load(); } }, s.label)));

  const langSel = src.id === 'storyweaver'
    ? h('select', { class: 'select', 'aria-label': 'Story language', onchange: (e: Event) => { localStorage.setItem('quire.swLang', (e.target as HTMLSelectElement).value); load(); } },
      ...SW_LANGS.map((l) => h('option', { value: l, selected: (localStorage.getItem('quire.swLang') || 'English') === l }, l)))
    : src.id === 'storybooks'
      ? h('select', { class: 'select', 'aria-label': 'Story language', onchange: (e: Event) => { setGsLang((e.target as HTMLSelectElement).value); load(); } },
        ...GS_LANGS.map(([code, label]) => h('option', { value: code, selected: gsLang() === code }, label)))
      : null;

  let gen = 0;
  const show = async (p: Promise<Page>, append: boolean) => {
    const my = ++gen;
    if (!append) results.replaceChildren(...skeletons());
    more.replaceChildren();
    const slow = window.setTimeout(() => {
      if (my === gen && !append) results.prepend(h('p', { class: 'muted empty slow-note' }, `${src.name} is taking a while to answer — hang on…`));
    }, 4000);
    try {
      const pg = await p;
      clearTimeout(slow);
      if (my !== gen) return;
      const owned = new Set((await allBooks()).filter((b) => b.hasFile).map((b) => b.id));
      if (!append) results.replaceChildren();
      results.querySelector('.slow-note')?.remove();
      results.append(...pg.items.map((it) => card({ ...it, owned: owned.has(it.id) }, open)));
      if (!results.children.length) results.replaceChildren(h('p', { class: 'muted empty' }, 'Nothing found. Try another search.'));
      if (pg.next) {
        const btn = h('button', { class: 'btn ghost', onclick: () => show(pg.next!(), true) }, 'Load more');
        more.replaceChildren(btn);
      }
    } catch {
      clearTimeout(slow);
      if (my !== gen) return;
      results.replaceChildren(h('p', { class: 'muted empty' }, `Couldn’t reach ${src.name}. Check your connection and try again — your library still works offline.`));
    }
  };
  const load = () => {
    renderChips();
    if (q && src.search) show(src.search(q), false);
    else show((src.shelves.find((s) => s.id === shelf) ?? src.shelves[0]).load(), false);
  };

  body.replaceChildren(
    h('div', { class: 'source-banner' },
      h('div', { class: 'source-art', html: landscape(src.id, { w: 900, h: 240, palette: ART[src.id] ?? 0, ground: 0.28 }).svg }),
      h('div', { class: 'source-banner-text' }, h('div', { class: 'source-name' }, src.name), h('p', { class: 'source-blurb' }, src.blurb)),
      langSel),
    form ?? "",
    chips,
    results,
    more,
  );
  load();
}

const skeletons = () => Array.from({ length: 12 }, () => h('div', { class: 'card skeleton' }, h('div', { class: 'cover cover-md' }), h('div', { class: 'sk-line' }), h('div', { class: 'sk-line short' })));

function card(it: Item, open: (b: BookMeta) => void) {
  const c = cover({ title: it.title, author: it.author }, 'md');
  if (it.cover) {
    const im = h('img', { src: it.cover, alt: '', loading: 'lazy', class: 'g-img', referrerpolicy: 'no-referrer', onerror: () => im.remove() });
    c.appendChild(im);
  }
  return h('article', { class: 'card' },
    h('button', { class: 'card-cover', onclick: () => detail(it, open), 'aria-label': it.title }, c),
    h('div', { class: 'card-meta' },
      h('div', { class: 'card-title', title: it.title }, it.title),
      h('div', { class: 'card-sub' }, h('span', null, it.author), it.owned ? h('span', { class: 'badge done' }, 'In library') : it.external ? h('span', { class: 'badge' }, 'Web') : null)),
  );
}

export async function openExternal(url: string) {
  if (native) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
  } else window.open(url, '_blank', 'noopener');
}

function pickFile(onDone: (b: BookMeta) => void) {
  const input = h('input', { type: 'file', accept: '.pdf,.epub,.mobi,.azw3,.azw,.cbz,.cbr,application/pdf,application/epub+zip' }) as HTMLInputElement;
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      toast(`Importing ${f.name}…`, 10000);
      onDone(await importFile(f));
    } catch (e) {
      toast((e as Error).message, 6000);
    }
  };
  input.click();
}

function detail(it: Item, open: (b: BookMeta) => void) {
  const c = cover({ title: it.title, author: it.author }, 'md');
  if (it.cover) c.appendChild(h('img', { src: it.cover, alt: '', class: 'g-img', referrerpolicy: 'no-referrer' }));
  let action: Node;
  if (it.external && it.owned) {
    action = h('button', { class: 'btn wide', onclick: async () => { const b = await db.get<BookMeta>('books', it.id); close(); if (b) open(b); } }, 'Open');
  } else if (it.external) {
    const go = () => {
      if (it.id.startsWith('sw:')) rememberStoryWeaver({ slug: it.id.slice(3), title: it.title, author: it.author, cover: it.cover });
      openExternal(it.external!);
    };
    action = h('div', { class: 'detail-actions' },
      h('button', { class: 'btn wide', onclick: go }, 'Read on StoryWeaver ↗'),
      h('p', { class: 'muted small' }, 'StoryWeaver asks for a free account to read or download. Download the PDF or ePub there, then add it here:'),
      h('button', { class: 'btn ghost wide', onclick: () => pickFile((b) => (close(), open(b))) }, icon('upload', 16), 'Add the downloaded file'));
  } else {
    const btn = h('button', { class: 'btn wide' }, it.owned ? 'Open' : 'Get it free & read') as HTMLButtonElement;
    btn.onclick = async () => {
      btn.disabled = true;
      btn.replaceChildren(h('span', { class: 'spinner' }), 'Downloading…');
      try {
        const m = await addRemote(it.remote!);
        close();
        open(m);
      } catch (e) {
        toast((e as Error).message, 6000);
        btn.disabled = false;
        btn.textContent = 'Try again';
      }
    };
    action = btn;
  }
  const body = h('div', { class: 'g-detail' },
    h('div', { class: 'g-detail-top' }, c, h('div', null, h('h3', null, it.title), h('div', { class: 'muted' }, it.author), it.note ? h('div', { class: 'muted small' }, it.note) : null)),
    it.summary ? h('p', { class: 'g-summary' }, it.summary) : null,
    it.subjects?.length ? h('div', { class: 'chips' }, ...it.subjects.map((s) => h('span', { class: 'chip static' }, s))) : null,
    action,
  );
  const close = sheet('Book details', body, { side: 'right' });
}

// ---------------------------------------------------------------- OPDS catalogues

function opdsView(body: HTMLElement, open: (b: BookMeta) => void) {
  const list = h('div', { class: 'opds-list' });
  const renderList = () => list.replaceChildren(...opdsCatalogs().map((c) => h('div', { class: 'opds-row' },
    h('button', { class: 'opds-open', onclick: () => browse(c.url, c.name, (c as any).auth) }, icon('library', 18), h('span', null, h('strong', null, c.name), h('span', { class: 'muted small' }, c.url))),
    opdsCatalogs().indexOf(c) > 0 ? h('button', { class: 'icon-btn', 'aria-label': `Remove ${c.name}`, onclick: () => { removeOpdsCatalog(c.url); renderList(); } }, icon('trash', 16)) : null)));
  const name = h('input', { class: 'input', placeholder: 'Name, e.g. My Calibre' }) as HTMLInputElement;
  const url = h('input', { class: 'input', type: 'url', placeholder: 'Catalogue address (OPDS), e.g. http://192.168.1.5:8080/opds', inputmode: 'url' }) as HTMLInputElement;
  const auth = h('input', { class: 'input', placeholder: 'user:password (optional)', autocomplete: 'off' }) as HTMLInputElement;
  const add = h('form', { class: 'opds-add', onsubmit: (e: Event) => {
    e.preventDefault();
    try {
      const u = new URL(url.value.trim());
      addOpdsCatalog({ name: name.value.trim() || u.host, url: u.toString(), ...(auth.value.trim() ? { auth: auth.value.trim() } : {}) } as any);
      name.value = url.value = auth.value = '';
      renderList();
    } catch {
      toast('That doesn’t look like a web address.');
    }
  } }, name, url, auth, h('button', { class: 'btn' }, 'Add catalogue'));

  const crumbs: { title: string; url: string }[] = [];
  const browse = async (u: string, title: string, a?: string, push = true) => {
    if (push) crumbs.push({ title, url: u });
    const area = h('div', null, h('div', { class: 'loading' }, h('span'), h('span'), h('span')));
    const back = h('button', { class: 'btn ghost small', onclick: () => { crumbs.pop(); const prev = crumbs[crumbs.length - 1]; prev ? browse(prev.url, prev.title, a, false) : opdsView(body, open); } }, '← Back');
    body.replaceChildren(h('div', { class: 'row-between' }, back, h('strong', null, title)), area);
    try {
      const feed = await opdsFeed(u, a);
      renderFeed(feed, area, open, (l) => browse(l.url, l.title, a), a);
    } catch (e) {
      area.replaceChildren(h('p', { class: 'muted empty' }, `Couldn’t open this catalogue (${(e as Error).message}).`));
    }
  };

  body.replaceChildren(
    h('div', { class: 'source-head' }, h('p', { class: 'muted source-blurb' }, 'Browse any OPDS catalogue: your own Calibre library (Calibre’s Content server), Kavita or Komga for comics, or library and publisher feeds.')),
    list,
    h('h3', { class: 'opds-h' }, 'Add a catalogue'),
    add,
  );
  renderList();
}

function renderFeed(feed: OpdsFeed, area: HTMLElement, open: (b: BookMeta) => void, go: (l: { title: string; url: string }) => void, auth?: string) {
  const grid = h('div', { class: 'grid discover-grid' });
  const more = h('div', { class: 'more-row' });
  const add = async (p: Page) => {
    const owned = new Set((await allBooks()).filter((b) => b.hasFile).map((b) => b.id));
    grid.append(...p.items.map((it) => card({ ...it, owned: owned.has(it.id) }, open)));
    more.replaceChildren(p.next ? h('button', { class: 'btn ghost', onclick: async () => add(await p.next!()) }, 'Load more') : '');
  };
  const search = feed.search
    ? h('form', { class: 'discover-search', onsubmit: async (e: Event) => {
        e.preventDefault();
        const q = (search!.querySelector('input') as HTMLInputElement).value.trim();
        if (!q) return;
        area.replaceChildren(h('div', { class: 'loading' }, h('span'), h('span'), h('span')));
        try {
          renderFeed(await feed.search!(q), area, open, go, auth);
        } catch {
          area.replaceChildren(h('p', { class: 'muted empty' }, 'Search failed.'));
        }
      } }, icon('search'), h('input', { type: 'search', class: 'input big', placeholder: `Search ${feed.title}` }))
    : null;
  area.replaceChildren(
    search ?? '',
    feed.links.length ? h('div', { class: 'opds-nav' }, ...feed.links.map((l) => h('button', { class: 'opds-link', onclick: () => go(l) }, h('strong', null, l.title), l.summary ? h('span', { class: 'muted small' }, l.summary) : null, icon('next', 16)))) : '',
    grid,
    more,
  );
  add(feed);
  if (!feed.items.length && !feed.links.length) area.append(h('p', { class: 'muted empty' }, 'This catalogue page is empty.'));
}

// ---------------------------------------------------------------- a link

function linkView(body: HTMLElement, open: (b: BookMeta) => void) {
  const input = h('input', { class: 'input big', type: 'url', inputmode: 'url', placeholder: 'https://… a book file, or a web page with stories' }) as HTMLInputElement;
  const btn = h('button', { class: 'btn' }, 'Add to library') as HTMLButtonElement;
  const form = h('form', { class: 'link-form', onsubmit: async (e: Event) => {
    e.preventDefault();
    let it: Item;
    try {
      it = linkItem(input.value.trim(), (m) => (btn.textContent = m));
    } catch {
      return toast('That doesn’t look like a web address.');
    }
    btn.disabled = true;
    btn.textContent = 'Downloading…';
    try {
      open(await addRemote(it.remote!));
    } catch (err) {
      toast((err as Error).message, 6000);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add to library';
    }
  } }, input, btn);
  body.replaceChildren(
    h('div', { class: 'source-head' }, h('p', { class: 'muted source-blurb' }, 'Paste a direct link to a DRM-free book or comic — from a publisher, a library, a newsletter or your own cloud storage — and Quire downloads it to your device. Paste a web page (a story, or a page of stories) and Quire saves its text and pictures as a book you can read offline.')),
    form,
    native ? h('p', { class: 'muted small' }, 'Tip: in your browser or Files app, choose “Open with” or “Share” → Quire to add a file you already downloaded.') : '',
  );
}
