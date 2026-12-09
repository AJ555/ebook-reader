import '@fontsource/literata/400.css';
import '@fontsource/literata/400-italic.css';
import '@fontsource/literata/600.css';
import '@fontsource/eb-garamond/400.css';
import '@fontsource/eb-garamond/400-italic.css';
import '@fontsource-variable/fraunces';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource-variable/inter';
import '@fontsource/lora/400.css';
import '@fontsource/lora/400-italic.css';
import '@fontsource/lora/600.css';
import '@fontsource/merriweather/400.css';
import '@fontsource/merriweather/400-italic.css';
import '@fontsource/merriweather/700.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/400-italic.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/crimson-pro/400.css';
import '@fontsource/crimson-pro/400-italic.css';
import '@fontsource/crimson-pro/600.css';
import '@fontsource/libre-baskerville/400.css';
import '@fontsource/libre-baskerville/400-italic.css';
import '@fontsource/libre-baskerville/700.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/400-italic.css';
import '@fontsource/nunito/700.css';
import '@fontsource/lexend/400.css';
import '@fontsource/lexend/600.css';
import '@fontsource/opendyslexic/400.css';
import '@fontsource/opendyslexic/700.css';
import '@fontsource/noto-serif-devanagari/400.css';
import '@fontsource/noto-serif-devanagari/600.css';
import './styles.css';
import './design.css';

import { FORMAT_LABEL, allBooks, deleteBook, importFile, seedClassics, tidyImportedTitles } from './books';
import { discoverView } from './discover';
import { onBackButton, onOpenedFile, saveFile, setSystemBars } from './native';
import { grainUrl, landscape } from './art';
import { cover } from './covers';
import { db, today, type Annotation, type BookMeta, type DayStat, type VocabWord } from './db';
import { activeReader, openReader } from './reader/reader';
import { THEMES, applyTheme, effectiveTheme, onSettings, settings, update } from './settings';
import { settingsPanel } from './settingsPanel';
import { closeSheets, confirmDialog, escapeHtml, fmtMinutes, h, icon, iconBtn, sheet, toast } from './ui';

const app = document.getElementById('app')!;
applyTheme();
document.documentElement.style.setProperty('--grain', `url(${grainUrl()})`);

// Eye-comfort overlays sit above everything (pointer-events: none).
document.body.append(h('div', { class: 'warm-overlay' }), h('div', { class: 'dim-overlay' }));

type Route = 'home' | 'library' | 'discover' | 'notes' | 'insights';
const TABS: [Route, string, string][] = [['home', 'Home', 'home'], ['library', 'Library', 'library'], ['discover', 'Discover', 'compass'], ['notes', 'Notes', 'note'], ['insights', 'Insights', 'chart']];
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function nav(active: Route) {
  const tab = (r: Route, label: string, ic: string) =>
    h('a', { href: `#/${r}`, class: `tab ${active === r ? 'on' : ''}`, 'aria-current': active === r ? 'page' : undefined }, icon(ic, 21), h('span', { class: 'tab-label' }, label));
  const night = THEMES[effectiveTheme()].dark;
  return h('header', { class: 'topbar' },
    h('a', { href: '#/home', class: 'wordmark', 'aria-label': 'Quire home' }, h('span', { class: 'wm-q' }, 'Q'), 'uire'),
    h('nav', { class: 'tabs-main', 'aria-label': 'Sections' }, ...TABS.map(([r, l, ic]) => tab(r, l, ic))),
    h('div', { class: 'top-tools' },
      iconBtn(night ? 'sun' : 'moon', night ? 'Light theme' : 'Night theme', () => {
        update({ theme: night ? 'paper' : 'night', autoNight: night ? false : settings.autoNight });
        route();
      }),
      iconBtn('type', 'Display & comfort', () => sheet('Display', settingsPanel(), { side: 'right' })),
    ),
  );
}

let shown: Route | null = null;
function page(active: Route, ...content: (Node | null)[]) {
  const same = shown === active;
  shown = active;
  const render = () => {
    app.replaceChildren(h('div', { class: `page page-${active}` }, nav(active), h('main', { class: 'main' }, ...content)));
    if (!same) window.scrollTo(0, 0);
  };
  // Moving between sections cross-fades; re-rendering the same one doesn't.
  const vt = (document as any).startViewTransition?.bind(document);
  if (vt && !same && !reducedMotion() && app.querySelector('.page')) vt(render);
  else render();
}

/** The small "QUIRE / SECTION" label and headline that open each screen. */
function head(section: string, title: string | Node, lede?: string | Node | null, extra?: Node | null) {
  return h('section', { class: 'page-head' },
    h('div', { class: 'masthead' }, h('span', null, 'Quire'), h('i', null, '/'), h('span', null, section)),
    h('h1', null, title),
    lede ? h('p', { class: 'lede' }, lede) : null,
    extra ?? null,
  );
}
const dot = (text: string) => h('span', null, text, h('span', { class: 'accent-dot' }, '.'));

// ------------------------------------------------------------------ home

const ACCEPT = '.epub,.pdf,.mobi,.azw,.azw3,.prc,.cbz,.cbr,.txt,.md,.html,.htm,application/epub+zip,application/pdf,application/x-mobipocket-ebook,application/vnd.comicbook+zip,application/vnd.comicbook-rar';

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? 'Late-night pages' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : hr < 21 ? 'Good evening' : 'Quiet hours';
}

async function todayMinutes() {
  const stats = await db.all<DayStat>('stats');
  const byDate = new Map(stats.map((s) => [s.date, s.ms]));
  let streak = 0;
  const d = new Date();
  if (!((byDate.get(today(d)) ?? 0) >= 60000)) d.setDate(d.getDate() - 1);
  while ((byDate.get(today(d)) ?? 0) >= 60000) (streak++, d.setDate(d.getDate() - 1));
  return { min: Math.floor((byDate.get(today()) ?? 0) / 60000), streak };
}

function miniRing(pct: number) {
  const R = 9;
  const C = 2 * Math.PI * R;
  return h('span', { class: 'mini-ring', html: `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="${R}" class="ring-bg"/><circle cx="12" cy="12" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.min(1, pct))}" transform="rotate(-90 12 12)"/></svg>` });
}

function progressBar(p: number) {
  return h('div', { class: 'progress' }, h('span', { style: { width: `${Math.round(p * 100)}%` } }));
}

function statusOf(b: BookMeta) {
  const pct = Math.round(b.progress * 100);
  return b.finished ? 'Finished' : pct ? `Reading · ${pct}%` : 'To read';
}

async function homeView() {
  const books = await allBooks();
  const reading = books.filter((b) => b.lastOpened && !b.finished).sort((a, b) => b.lastOpened! - a.lastOpened!);
  const current = reading[0];
  const { min, streak } = await todayMinutes();
  const goal = settings.dailyGoal;

  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const goalChip = h('a', { href: '#/insights', class: 'goal-chip' }, miniRing(min / goal),
    h('span', null, h('strong', null, `${min}`), ` of ${goal} min today`), streak > 1 ? h('span', { class: 'streak-chip' }, `${streak}-day streak`) : null);

  let hero: Node;
  if (current) {
    const pct = Math.round(current.progress * 100);
    const left = current.minutesLeft;
    hero = h('section', { class: 'continue' },
      h('div', { class: 'section-label' }, 'Continue reading'),
      h('div', { class: 'continue-body' },
        h('button', { class: 'continue-cover', onclick: (e: Event) => openFrom(current, e), 'aria-label': `Continue ${current.title}` }, cover(current, 'lg')),
        h('div', { class: 'continue-meta' },
          h('div', { class: 'continue-title-row' }, h('h2', null, current.title), h('span', { class: 'pct' }, `${pct}%`)),
          h('div', { class: 'muted' }, current.author),
          progressBar(current.progress),
          h('div', { class: 'continue-sub' }, h('span', null, current.chapterLabel ?? ''), left ? h('span', null, `About ${fmtMinutes(left)} left`) : null),
          h('button', { class: 'btn accent wide', onclick: (e: Event) => openFrom(current, e) }, 'Continue reading', icon('chev', 16)),
        ),
      ),
    );
  } else {
    const first = books.find((b) => b.source === 'classic') ?? books[0];
    hero = h('section', { class: 'welcome' },
      h('div', { class: 'welcome-art', html: landscape('quire-welcome', { w: 600, h: 260, palette: 0, style: 'sea', ground: 0.3 }).svg }),
      h('div', { class: 'welcome-text' },
        h('div', { class: 'section-label' }, 'Your first page'),
        h('h2', null, 'Sixteen classics are already on your shelf.'),
        h('p', { class: 'muted' }, 'Open one now, import your own books and comics, or find thousands more free ones.'),
        h('div', { class: 'row' },
          first ? h('button', { class: 'btn accent', onclick: () => open(first) }, `Start ${first.title.replace(/[;:].*$/, '')}`) : null,
          h('a', { class: 'btn ghost', href: '#/discover' }, 'Discover books')),
      ),
    );
  }

  const others = reading.slice(1, 10);
  const strip = others.length
    ? h('section', { class: 'home-section' },
        h('div', { class: 'section-head' }, h('h3', null, 'Also reading'), h('a', { href: '#/library', class: 'see-all', onclick: () => (filter = 'reading') }, 'See all')),
        h('div', { class: 'strip' }, ...others.map((b) => h('button', { class: 'strip-item', onclick: (e: Event) => openFrom(b, e) },
          cover(b, 'sm'), h('span', { class: 'strip-title' }, b.title), progressBar(b.progress)))))
    : null;

  const groups = collectionsOf(books);
  const stacks = groups.length
    ? h('section', { class: 'home-section' },
        h('div', { class: 'section-head' }, h('h3', null, 'Collections'), h('a', { href: '#/library', class: 'see-all' }, 'Library')),
        h('div', { class: 'stacks' }, ...groups.map((g) => stackCard(g.name, g.books, g.filter))))
    : null;

  const upNext = books.filter((b) => !b.progress && !b.finished).sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
  const next = upNext.length
    ? h('section', { class: 'home-section' },
        h('div', { class: 'section-head' }, h('h3', null, 'Up next'), h('a', { href: '#/library', class: 'see-all', onclick: () => (filter = 'unread') }, 'See all')),
        shelves(upNext, 2))
    : null;

  page('home',
    head(date, dot(greeting()), null, goalChip),
    hero,
    strip,
    stacks,
    next,
    h('footer', { class: 'foot-note' }, 'Your books, notes and progress stay on this device.'),
  );
}

function collectionsOf(books: BookMeta[]) {
  const names = [...new Set(books.flatMap((b) => b.collections))].sort();
  const out = names.map((n) => ({ name: n, books: books.filter((b) => b.collections.includes(n)), filter: 'c:' + n }));
  const fin = books.filter((b) => b.finished);
  if (fin.length) out.push({ name: 'Finished', books: fin, filter: 'finished' });
  const unread = books.filter((b) => !b.progress && !b.finished);
  if (unread.length) out.push({ name: 'To read', books: unread, filter: 'unread' });
  return out.filter((g) => g.books.length);
}

function stackCard(name: string, list: BookMeta[], f: string) {
  const top = list.slice(0, 4);
  return h('button', { class: 'stack-card', onclick: () => { filter = f; location.hash = '#/library'; } },
    h('div', { class: 'stack-name' }, name),
    h('div', { class: `fan fan-${top.length}` }, ...top.map((b, i) => h('div', { class: 'fan-item', style: { '--i': String(i), '--n': String(top.length) } as any }, cover(b, 'sm')))),
    h('div', { class: 'stack-count' }, `${list.length} ${list.length === 1 ? 'book' : 'books'}`));
}

// ------------------------------------------------------------------ library

let filter: 'all' | 'reading' | 'unread' | 'finished' | string = 'all';
let sort: 'recent' | 'title' | 'author' | 'progress' = (localStorage.getItem('quire.sort') as any) || 'recent';
let view: 'shelf' | 'grid' | 'list' = (localStorage.getItem('quire.view') as any) || 'shelf';
let query = '';

async function libraryView() {
  const books = await allBooks();
  const count = (f: (b: BookMeta) => boolean) => books.filter(f).length;
  const groups = collectionsOf(books).filter((g) => g.filter.startsWith('c:'));
  const pills = h('div', { class: 'pills' },
    ...([['all', 'All', books.length], ['reading', 'Reading', count((b) => b.progress > 0 && !b.finished)], ['unread', 'To read', count((b) => !b.progress && !b.finished)], ['finished', 'Finished', count((b) => !!b.finished)]] as const)
      .map(([v, l, n]) => h('button', { class: `pill ${filter === v ? 'on' : ''}`, onclick: () => ((filter = v), libraryView()) }, l, h('span', { class: 'pill-n' }, String(n)))),
    ...groups.map((g) => h('button', { class: `pill ${filter === g.filter ? 'on' : ''}`, onclick: () => ((filter = g.filter), libraryView()) }, g.name, h('span', { class: 'pill-n' }, String(g.books.length)))),
  );

  const matches = (b: BookMeta) => {
    if (query && !`${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase())) return false;
    if (filter === 'reading') return b.progress > 0 && !b.finished;
    if (filter === 'unread') return !b.progress && !b.finished;
    if (filter === 'finished') return !!b.finished;
    if (filter.startsWith('c:')) return b.collections.includes(filter.slice(2));
    return true;
  };
  const sorted = () => books.filter(matches).sort((a, b) =>
    sort === 'title' ? a.title.localeCompare(b.title)
    : sort === 'author' ? a.author.split(' ').pop()!.localeCompare(b.author.split(' ').pop()!)
    : sort === 'progress' ? b.progress - a.progress
    : (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt));

  const fileInput = h('input', { type: 'file', accept: ACCEPT, multiple: true, hidden: true, onchange: (e: Event) => importFiles((e.target as HTMLInputElement).files) }) as HTMLInputElement;
  const search = h('input', { type: 'search', class: 'input', placeholder: 'Title or author', value: query, 'aria-label': 'Search your library', oninput: (e: Event) => ((query = (e.target as HTMLInputElement).value), renderBooks()) }) as HTMLInputElement;
  const searchBox = h('label', { class: `lib-search ${query ? 'open' : ''}` }, icon('search', 18), search);
  const sortSel = h('select', { class: 'select', 'aria-label': 'Sort', onchange: (e: Event) => ((sort = (e.target as HTMLSelectElement).value as any), localStorage.setItem('quire.sort', sort), renderBooks()) },
    ...([['recent', 'Recent'], ['title', 'Title'], ['author', 'Author'], ['progress', 'Progress']] as const).map(([v, l]) => h('option', { value: v, selected: sort === v }, l)));
  const views = h('div', { class: 'view-seg', role: 'radiogroup', 'aria-label': 'View' });
  const renderViews = () => views.replaceChildren(...([['shelf', 'Shelf', 'shelf'], ['grid', 'Grid', 'grid'], ['list', 'List', 'list']] as const).map(([v, l, ic]) =>
    h('button', { class: view === v ? 'on' : '', role: 'radio', 'aria-checked': String(view === v), 'aria-label': `${l} view`, title: l, onclick: () => { view = v; localStorage.setItem('quire.view', v); renderViews(); renderBooks(); } }, icon(ic, 18))));
  renderViews();

  const area = h('div', { class: 'lib-area' });
  const renderBooks = () => {
    const list = sorted();
    if (!list.length) return area.replaceChildren(h('p', { class: 'muted empty' }, query ? 'Nothing matches that search.' : 'No books here yet.'));
    area.replaceChildren(view === 'shelf' ? shelves(list) : view === 'list' ? h('div', { class: 'book-list' }, ...list.map(listRow)) : h('div', { class: 'grid' }, ...list.map(bookCard)));
  };
  renderBooks();

  page('library',
    head('Library', dot('Your library'), `${books.length} books · ${count((b) => !!b.finished)} finished`),
    h('div', { class: 'lib-tools' }, searchBox, sortSel, views, h('button', { class: 'btn', onclick: () => fileInput.click() }, icon('plus', 16), 'Import'), fileInput),
    pills,
    area,
  );
  if (query) search.focus();
}

function bookCard(b: BookMeta, i = 0) {
  const pct = Math.round(b.progress * 100);
  const status = b.finished ? 'Finished' : pct ? `${pct}%` : b.source === 'import' ? FORMAT_LABEL[b.format] : 'New';
  return h('article', { class: 'card', style: { '--i': String(i) } as any },
    h('button', { class: 'card-cover', onclick: (e: Event) => openFrom(b, e), 'aria-label': `Open ${b.title}` }, cover(b, 'md'),
      pct && !b.finished ? h('span', { class: 'card-progress' }, h('span', { style: { width: `${pct}%` } })) : null),
    h('div', { class: 'card-meta' },
      h('div', { class: 'card-title-row' },
        h('div', { class: 'card-title', title: b.title }, b.title),
        iconBtn('more', `More options for ${b.title}`, (e) => (e.stopPropagation(), bookMenu(b)), 'card-more')),
      h('div', { class: 'card-sub' }, h('span', null, b.author), h('span', { class: `badge ${b.finished ? 'done' : ''}` }, status)),
    ),
  );
}

function listRow(b: BookMeta, i = 0) {
  return h('div', { class: 'list-row', style: { '--i': String(i) } as any },
    h('button', { class: 'list-main', onclick: (e: Event) => openFrom(b, e) },
      cover(b, 'sm'),
      h('span', { class: 'list-text' },
        h('span', { class: 'list-title' }, b.title),
        h('span', { class: 'list-sub' }, statusOf(b), b.author ? ` · ${b.author}` : ''),
        b.progress > 0 && !b.finished ? progressBar(b.progress) : null),
      h('span', { class: 'list-chev' }, icon('chev', 18))),
    iconBtn('more', `More options for ${b.title}`, () => bookMenu(b), 'list-more'));
}

// A bookshelf: books stand on wooden shelves, with the odd plant or bookend.
const DECOR = [
  // succulent in a clay pot
  '<svg viewBox="0 0 60 70"><path d="M14 44h32l-4 24H18z" fill="#c46a45"/><path d="M12 40h36v6H12z" fill="#b25c3a"/><g fill="#6f948a"><ellipse cx="30" cy="30" rx="6" ry="13"/><ellipse cx="20" cy="34" rx="5" ry="11" transform="rotate(-35 20 34)"/><ellipse cx="40" cy="34" rx="5" ry="11" transform="rotate(35 40 34)"/></g><g fill="#3e6661"><ellipse cx="25" cy="36" rx="4" ry="8" transform="rotate(-15 25 36)"/><ellipse cx="35" cy="36" rx="4" ry="8" transform="rotate(15 35 36)"/></g></svg>',
  // arched bookend
  '<svg viewBox="0 0 60 70"><path d="M10 68V30a20 20 0 0140 0v38z" fill="#2d4752"/><path d="M18 68V32a12 12 0 0124 0v36z" fill="#efe3d0" opacity=".9"/><circle cx="30" cy="34" r="6" fill="#c8643f"/><path d="M18 68h24v-14c-6-6-18-6-24 0z" fill="#1c2e37" opacity=".85"/></svg>',
  // a small stack of books lying flat, with a candle
  '<svg viewBox="0 0 60 70"><rect x="6" y="58" width="44" height="10" rx="2" fill="#8d5a5b"/><rect x="10" y="49" width="38" height="9" rx="2" fill="#dcae8c"/><rect x="8" y="41" width="40" height="8" rx="2" fill="#2d4752"/><rect x="24" y="22" width="10" height="19" rx="2" fill="#f3e8d6"/><path d="M29 12c3 4 3 7 0 9-3-2-3-5 0-9z" fill="#e09c68"/></svg>',
  // vase with a sprig
  '<svg viewBox="0 0 60 70"><path d="M24 40c-8 6-8 22 6 28 14-6 14-22 6-28v-6H24z" fill="#5d7864"/><path d="M30 34C28 22 22 14 14 10M30 34c2-10 8-18 16-20M30 34V8" stroke="#3e4a3a" stroke-width="1.5" fill="none"/><g fill="#c26a45"><circle cx="14" cy="10" r="3"/><circle cx="46" cy="14" r="3"/><circle cx="30" cy="8" r="3"/></g></svg>',
];

function shelves(list: BookMeta[], maxRows = Infinity) {
  const w = Math.min(window.innerWidth, 1280);
  const per = w < 420 ? 3 : w < 620 ? 4 : w < 900 ? 5 : w < 1150 ? 6 : 7;
  const rows: HTMLElement[] = [];
  let i = 0;
  let r = 0;
  while (i < list.length && r < maxRows) {
    const decorHere = r % 3 !== 1;
    const take = decorHere ? per - 1 : per;
    const books = list.slice(i, i + take);
    i += take;
    const items: HTMLElement[] = books.map((b, k) => h('button', { class: 'shelf-book', style: { '--i': String(k + r * per) } as any, onclick: (e: Event) => openFrom(b, e), 'aria-label': `${b.title}, ${statusOf(b)}`, title: b.title },
      cover(b, 'md'), b.progress > 0 && !b.finished ? h('span', { class: 'card-progress' }, h('span', { style: { width: `${Math.round(b.progress * 100)}%` } })) : null));
    if (decorHere) {
      const d = h('div', { class: 'shelf-decor', 'aria-hidden': 'true', html: DECOR[(r + list.length) % DECOR.length] });
      if (r % 2) items.unshift(d);
      else items.push(d);
    }
    while (items.length < per) items.push(h('div', { class: 'shelf-gap' }));
    rows.push(h('div', { class: 'shelf-row', style: { '--per': String(per) } as any }, h('div', { class: 'shelf-items' }, ...items), h('div', { class: 'shelf-plank' })));
    r++;
  }
  return h('div', { class: 'bookshelf' }, ...rows);
}

async function bookMenu(b: BookMeta) {
  const coll = h('input', { class: 'input', placeholder: 'Add to collection…' }) as HTMLInputElement;
  const body = h('div', { class: 'book-menu' },
    h('div', { class: 'bm-head' }, cover(b, 'sm'), h('div', null, h('strong', null, b.title), h('div', { class: 'muted' }, b.author), h('div', { class: 'muted small' }, statusOf(b)))),
    b.description ? h('p', { class: 'muted small' }, b.description) : null,
    h('button', { class: 'menu-item', onclick: () => (close(), open(b)) }, icon('book', 18), b.progress ? 'Continue reading' : 'Start reading'),
    h('button', { class: 'menu-item', onclick: async () => { b.finished = !b.finished; if (!b.finished && b.progress >= 0.99) { b.progress = 0; b.position = undefined; } await db.put('books', b); close(); route(); } }, icon('check', 18), b.finished ? 'Mark as unread' : 'Mark as finished'),
    h('div', { class: 'coll-row' }, coll, h('button', { class: 'btn small', onclick: async () => { const v = coll.value.trim(); if (!v) return; b.collections = [...new Set([...b.collections, v])]; await db.put('books', b); close(); route(); toast(`Added to ${v}`); } }, 'Add')),
    b.collections.length ? h('div', { class: 'chips' }, ...b.collections.map((c) => h('button', { class: 'chip on', title: 'Remove from collection', onclick: async () => { b.collections = b.collections.filter((x) => x !== c); await db.put('books', b); close(); route(); } }, c, ' ×'))) : null,
    h('button', { class: 'menu-item danger', onclick: async () => { if (await confirmDialog(`Remove “${b.title}” and its notes from this device?`)) { await deleteBook(b.id); close(); route(); } } }, icon('trash', 18), 'Remove from library'),
  );
  const close = sheet('Book', body, { side: 'right' });
}

async function importFiles(files: FileList | File[] | null) {
  if (!files?.length) return;
  for (const f of Array.from(files)) {
    try {
      toast(`Importing ${f.name}…`, 10000);
      const m = await importFile(f);
      toast(`Added “${m.title}”`);
    } catch (e) {
      toast((e as Error).message, 5000);
    }
  }
  if (shown === 'library' || shown === 'home') route();
}

// Drag & drop anywhere to import.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; document.body.classList.add('dropping'); } });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dropping'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  importFiles(e.dataTransfer?.files ?? null);
});

let returnTo = '#/home';
function open(b: BookMeta) {
  if (!location.hash.startsWith('#/read/')) returnTo = location.hash || '#/home';
  location.hash = `#/read/${encodeURIComponent(b.id)}`;
}
/** Open a book, letting its cover grow into the page. */
function openFrom(b: BookMeta, e?: Event) {
  const c = (e?.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('.cover');
  if (c && !reducedMotion()) {
    const r = c.getBoundingClientRect();
    const ghost = c.cloneNode(true) as HTMLElement;
    ghost.classList.add('cover-ghost');
    Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.appendChild(ghost);
    const s = Math.max(innerWidth / r.width, innerHeight / r.height) * 1.05;
    ghost.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${innerWidth / 2 - (r.left + r.width / 2)}px, ${innerHeight / 2 - (r.top + r.height / 2)}px) scale(${s})`, opacity: 0.15 },
    ], { duration: 420, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' }).finished.then(() => ghost.remove());
    setTimeout(() => open(b), 200);
    return;
  }
  open(b);
}

// ------------------------------------------------------------------ notes

let notesTab: 'notes' | 'words' = 'notes';
let notesFilter: 'all' | 'highlight' | 'note' | 'bookmark' = 'all';

async function notesView() {
  const [annos, books] = await Promise.all([db.all<Annotation>('annotations'), allBooks()]);
  const byId = new Map(books.map((b) => [b.id, b]));
  const seg = h('div', { class: 'seg compact' },
    h('button', { class: notesTab === 'notes' ? 'on' : '', onclick: () => ((notesTab = 'notes'), notesView()) }, 'Highlights'),
    h('button', { class: notesTab === 'words' ? 'on' : '', onclick: () => ((notesTab = 'words'), notesView()) }, 'Vocabulary'));
  if (notesTab === 'words') {
    page('notes', head('Notes', dot('Words worth keeping'), null, seg), await wordsArea());
    return;
  }
  const n = (k: typeof notesFilter) => annos.filter((a) => (k === 'all' ? true : k === 'note' ? !!a.note : a.kind === k)).length;
  const pills = h('div', { class: 'pills' }, ...([['all', 'All'], ['highlight', 'Highlights'], ['note', 'Notes'], ['bookmark', 'Bookmarks']] as const).map(([v, l]) =>
    h('button', { class: `pill ${notesFilter === v ? 'on' : ''}`, onclick: () => ((notesFilter = v), notesView()) }, l, h('span', { class: 'pill-n' }, String(n(v))))));
  const items = annos
    .filter((a) => byId.has(a.bookId) && (notesFilter === 'all' || (notesFilter === 'note' ? !!a.note : a.kind === notesFilter)))
    .sort((a, b) => b.createdAt - a.createdAt);
  const when = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const go = (a: Annotation) => {
    sessionStorage.setItem('quire.jump', JSON.stringify({ id: a.bookId, chapter: a.chapter, offset: a.start, end: a.end }));
    open(byId.get(a.bookId)!);
  };
  const list = items.length
    ? h('div', { class: 'note-cards' }, ...items.map((a, i) => {
        const b = byId.get(a.bookId)!;
        return h('button', { class: `note-card kind-${a.kind} ${a.note ? 'has-note' : ''}`, style: { '--i': String(i) } as any, onclick: () => go(a) },
          a.note || a.kind === 'bookmark' ? h('div', { class: 'note-thumb' }, cover(b, 'sm')) : null,
          h('div', { class: 'note-body' },
            a.kind === 'bookmark' ? h('div', { class: 'note-kind' }, icon('bookmark', 14), 'Bookmark') : null,
            a.note ? h('div', { class: 'note-own' }, a.note) : null,
            h('blockquote', { class: `note-quote c-${a.color ?? 'none'}` }, a.kind === 'bookmark' ? a.text : `“${a.text.length > 320 ? a.text.slice(0, 320) + '…' : a.text}”`),
            h('div', { class: 'note-foot' }, h('span', null, b.title), h('span', null, when(a.createdAt)))));
      }))
    : h('div', { class: 'empty-art' },
        h('div', { class: 'empty-pic', html: landscape('notes-empty', { w: 320, h: 160, palette: 2, style: 'hills', ground: 0.3 }).svg }),
        h('p', { class: 'muted' }, 'Select a passage while reading to highlight it or add a note. Everything you mark collects here.'));
  page('notes', head('Notes', dot('Reading notes'), `${n('highlight')} highlights · ${n('note')} notes · ${n('bookmark')} bookmarks`, seg), pills, list);
}

// ------------------------------------------------------------------ words (vocabulary builder)

async function wordsArea() {
  const words = (await db.all<VocabWord>('vocab')).sort((a, b) => b.createdAt - a.createdAt);
  let mode: 'list' | 'cards' = 'list';
  const area = h('div');
  const render = () => {
    if (mode === 'list') {
      area.replaceChildren(...(words.length ? words.map((w) => h('div', { class: `word-item ${w.mastered ? 'mastered' : ''}` },
        h('div', { class: 'word-top' }, h('strong', null, w.word), h('span', { class: 'muted small' }, w.bookTitle)),
        w.definition ? h('div', { class: 'word-def' }, w.definition) : null,
        h('div', { class: 'word-ctx', html: escapeHtml(w.context).replace(new RegExp(`\\b(${w.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i'), '<mark>$1</mark>') }),
        h('div', { class: 'word-actions' },
          h('button', { class: 'chip', onclick: async () => { w.mastered = !w.mastered; await db.put('vocab', w); render(); } }, w.mastered ? 'Learning again' : 'Mark mastered'),
          iconBtn('trash', 'Delete', async () => { await db.del('vocab', w.id); words.splice(words.indexOf(w), 1); render(); })),
      )) : [h('p', { class: 'muted empty' }, 'Words you look up while reading appear here, with the sentence where you found them.')]));
    } else {
      const deck = words.filter((w) => !w.mastered);
      if (!deck.length) return area.replaceChildren(h('p', { class: 'muted empty' }, 'No words to practise. Look up words while reading to build your deck.'));
      let i = 0;
      let flipped = false;
      const cardEl = h('button', { class: 'flashcard' });
      const show = () => {
        const w = deck[i];
        cardEl.classList.toggle('flipped', flipped);
        cardEl.replaceChildren(
          h('div', { class: 'fc-face fc-front' }, h('div', { class: 'fc-word' }, w.word), h('div', { class: 'fc-ctx', html: escapeHtml(w.context).replace(new RegExp(`\\b(${w.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i'), '<mark>$1</mark>') }), h('div', { class: 'muted small' }, 'Tap to reveal')),
          h('div', { class: 'fc-face fc-back' }, h('div', { class: 'fc-word' }, w.word), h('div', { class: 'fc-def' }, w.definition || 'No definition saved.'), h('div', { class: 'muted small' }, w.bookTitle)),
        );
      };
      cardEl.onclick = () => { flipped = !flipped; show(); };
      const nextBtn = (label: string, mastered: boolean) => h('button', { class: `btn ${mastered ? '' : 'ghost'}`, onclick: async () => {
        if (mastered) { deck[i].mastered = true; await db.put('vocab', deck[i]); }
        i = (i + 1) % deck.length; flipped = false; show();
      } }, label);
      show();
      area.replaceChildren(h('div', { class: 'fc-wrap' }, cardEl, h('div', { class: 'fc-actions' }, nextBtn('Still learning', false), nextBtn('Got it', true)), h('div', { class: 'muted small center' }, `${deck.length} words in deck`)));
    }
  };
  const seg = h('div', { class: 'seg compact' });
  const renderSeg = () => seg.replaceChildren(
    h('button', { class: mode === 'list' ? 'on' : '', onclick: () => { mode = 'list'; renderSeg(); render(); } }, 'All words'),
    h('button', { class: mode === 'cards' ? 'on' : '', onclick: () => { mode = 'cards'; renderSeg(); render(); } }, 'Flashcards'));
  renderSeg();
  render();
  return h('div', null,
    h('p', { class: 'lede words-lede' }, `${words.length} words collected, ${words.filter((w) => w.mastered).length} mastered.`), seg, area);
}

// ------------------------------------------------------------------ insights

async function insightsView() {
  const stats = await db.all<DayStat>('stats');
  const byDate = new Map(stats.map((s) => [s.date, s]));
  const books = await allBooks();
  const notes = await db.all<Annotation>('annotations');
  const minsToday = (byDate.get(today())?.ms ?? 0) / 60000;
  const goal = settings.dailyGoal;

  // Streak: consecutive days (ending today or yesterday) with ≥ 1 minute.
  let streak = 0;
  const d = new Date();
  if (!((byDate.get(today(d))?.ms ?? 0) >= 60000)) d.setDate(d.getDate() - 1);
  while ((byDate.get(today(d))?.ms ?? 0) >= 60000) {
    streak++;
    d.setDate(d.getDate() - 1);
  }

  const days: { label: string; date: string; min: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const x = new Date();
    x.setDate(x.getDate() - i);
    days.push({ label: x.toLocaleDateString(undefined, { weekday: 'narrow' }), date: x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), min: (byDate.get(today(x))?.ms ?? 0) / 60000 });
  }
  const maxMin = Math.max(goal, ...days.map((x) => x.min));
  const totalMs = stats.reduce((a, s) => a + s.ms, 0);
  const pct = Math.min(1, minsToday / goal);
  const R = 52;
  const C = 2 * Math.PI * R;

  const ring = h('div', { class: 'ring', html: `<svg viewBox="0 0 120 120" width="148" height="148" aria-hidden="true"><circle cx="60" cy="60" r="${R}" class="ring-bg"/><circle cx="60" cy="60" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" transform="rotate(-90 60 60)"/></svg>` },
    h('div', { class: 'ring-text' }, h('strong', null, String(Math.floor(minsToday))), h('span', null, `of ${goal} min`)));

  const goalSel = h('select', { class: 'select', 'aria-label': 'Daily goal', onchange: (e: Event) => { update({ dailyGoal: +(e.target as HTMLSelectElement).value }); insightsView(); } },
    ...[5, 10, 15, 20, 30, 45, 60, 90].map((m) => h('option', { value: m, selected: m === goal }, `${m} min a day`)));

  const tip = h('div', { class: 'bar-tip', role: 'tooltip' });
  const bars = h('div', { class: 'bars', role: 'list', 'aria-label': 'Minutes read per day, last 14 days' },
    h('div', { class: 'goal-line', style: { bottom: `${(goal / maxMin) * 100}%` } }, h('span', null, `Goal ${goal} min`)),
    ...days.map((x) => {
      const bar = h('div', { class: 'bar-col', role: 'listitem', tabindex: 0, 'aria-label': `${x.date}: ${Math.round(x.min)} minutes` },
        h('div', { class: 'bar', style: { height: `${Math.max(x.min ? 2 : 0, (x.min / maxMin) * 100)}%` } }),
        h('span', { class: 'bar-label' }, x.label));
      const showTip = () => { tip.textContent = `${x.date} · ${Math.round(x.min)} min`; tip.style.left = `${bar.offsetLeft + bar.offsetWidth / 2}px`; tip.classList.add('show'); };
      bar.addEventListener('pointerenter', showTip);
      bar.addEventListener('focus', showTip);
      bar.addEventListener('pointerleave', () => tip.classList.remove('show'));
      bar.addEventListener('blur', () => tip.classList.remove('show'));
      return bar;
    }),
    tip,
  );

  const stat = (value: string, label: string) => h('div', { class: 'stat' }, h('strong', null, value), h('span', null, label));
  const longest = books.filter((b) => b.readingMs).sort((a, b) => b.readingMs! - a.readingMs!).slice(0, 5);

  page('insights',
    head('Insights', dot(minsToday >= goal ? 'Goal reached today' : 'A little every day')),
    h('section', { class: 'insight-top' },
      h('div', { class: 'panel goal-panel' }, ring, h('div', null, h('div', { class: 'muted small' }, 'Today'), h('div', { class: 'streak' }, `${streak} day${streak === 1 ? '' : 's'}`), h('div', { class: 'muted small' }, 'reading streak'), goalSel)),
      h('div', { class: 'panel stats-panel' },
        stat(fmtMinutes(totalMs / 60000), 'total reading time'),
        stat(String(books.filter((b) => b.finished).length), 'books finished'),
        stat(String(notes.filter((n) => n.kind === 'highlight').length), 'highlights'),
        stat(`${Math.round(settings.charsPerMin / 5.7)} wpm`, 'your reading speed')),
    ),
    h('section', { class: 'panel' }, h('h3', null, 'Last 14 days'), bars),
    longest.length ? h('section', { class: 'panel' }, h('h3', null, 'Most time spent with'),
      ...longest.map((b) => h('button', { class: 'time-row', onclick: () => open(b) }, cover(b, 'sm'), h('span', { class: 'tr-title' }, b.title), h('span', { class: 'muted small' }, fmtMinutes(b.readingMs! / 60000))))) : null,
    h('section', { class: 'panel backup' }, h('h3', null, 'Backup'), h('p', { class: 'muted small' }, 'Export your progress, highlights, notes and vocabulary to a file, or restore them on another device.'),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: exportBackup }, icon('download', 16), 'Export'), h('button', { class: 'btn ghost', onclick: importBackup }, icon('upload', 16), 'Restore'))),
  );
}

async function exportBackup() {
  const data = { app: 'quire', version: 1, exportedAt: new Date().toISOString(), books: await allBooks(), annotations: await db.all('annotations'), vocab: await db.all('vocab'), stats: await db.all('stats'), settings };
  await saveFile(`quire-backup-${today()}.json`, JSON.stringify(data), 'application/json');
}

function importBackup() {
  const input = h('input', { type: 'file', accept: 'application/json,.json' }) as HTMLInputElement;
  input.onchange = async () => {
    try {
      const data = JSON.parse(await input.files![0].text());
      if (data.app !== 'quire') throw new Error('Not a Quire backup file.');
      const existing = new Map((await allBooks()).map((b) => [b.id, b]));
      for (const b of data.books as BookMeta[]) {
        const cur = existing.get(b.id);
        // Books without a file here are restored only if we can fetch them (classics).
        if (cur) await db.put('books', { ...cur, position: b.position, progress: b.progress, finished: b.finished, collections: b.collections, readingMs: b.readingMs, lastOpened: b.lastOpened });
        else if (b.url) await db.put('books', { ...b, hasFile: false });
      }
      for (const a of data.annotations ?? []) await db.put('annotations', a);
      for (const v of data.vocab ?? []) await db.put('vocab', v);
      for (const s of data.stats ?? []) await db.put('stats', s);
      toast('Backup restored');
      insightsView();
    } catch (e) {
      toast((e as Error).message, 5000);
    }
  };
  input.click();
}

// ------------------------------------------------------------------ router

async function route() {
  const hash = location.hash || '#/library';
  const m = hash.match(/^#\/read\/(.+)$/);
  if (m) {
    const book = await db.get<BookMeta>('books', decodeURIComponent(m[1]));
    if (!book) return void (location.hash = '#/home');
    shown = null;
    document.body.classList.add('reading');
    paintBars();
    await openReader(book, app, () => {
      document.body.classList.remove('reading');
      paintBars();
      if (location.hash.startsWith('#/read/')) location.hash = returnTo;
      else route();
    });
    return;
  }
  document.body.classList.remove('reading');
  if (hash.startsWith('#/discover')) discoverView(page as any, open);
  else if (hash.startsWith('#/words')) ((notesTab = 'words'), notesView());
  else if (hash.startsWith('#/notes')) notesView();
  else if (hash.startsWith('#/insights')) insightsView();
  else if (hash.startsWith('#/library')) libraryView();
  else homeView();
}

window.addEventListener('hashchange', () => {
  // Leaving the reader through browser Back: let it save and clean up first.
  if (activeReader.close && !location.hash.startsWith('#/read/')) return activeReader.close();
  route();
});

// Phone: Android's Back button closes sheets, then the book, then goes back a screen.
onBackButton(() => {
  const open = document.querySelector('.sheet-wrap .scrim, .dialog-wrap');
  if (open) {
    (document.querySelector('.dialog-wrap') as HTMLElement | null)?.remove();
    closeSheets();
    return true;
  }
  if (activeReader.close) {
    activeReader.close();
    return true;
  }
  if (location.hash && !location.hash.startsWith('#/home')) {
    location.hash = '#/home';
    return true;
  }
  return false;
});
// Books opened from other apps ("Open with" / "Share" → Quire).
onOpenedFile(async (file) => {
  try {
    toast(`Importing ${file.name}…`, 10000);
    const m = await importFile(file);
    toast(`Added “${m.title}”`);
    open(m);
  } catch (e) {
    toast((e as Error).message, 6000);
  }
});
const paintBars = () => {
  const t = THEMES[effectiveTheme()];
  setSystemBars({ dark: t.dark, color: t.bg, hidden: document.body.classList.contains('reading') });
};
onSettings(paintBars);

(async () => {
  await seedClassics();
  await tidyImportedTitles().catch(() => undefined);
  route();
  paintBars();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);
  if ('serviceWorker' in navigator && import.meta.env.PROD && !(window as any).Capacitor?.isNativePlatform?.()) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
})();
