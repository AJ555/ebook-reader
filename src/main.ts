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

import { FORMAT_LABEL, allBooks, deleteBook, importFile, seedClassics } from './books';
import { discoverView } from './discover';
import { onBackButton, onOpenedFile, saveFile, setSystemBars } from './native';
import { cover } from './covers';
import { db, today, type Annotation, type BookMeta, type DayStat, type VocabWord } from './db';
import { activeReader, openReader } from './reader/reader';
import { THEMES, applyTheme, effectiveTheme, onSettings, settings, update } from './settings';
import { settingsPanel } from './settingsPanel';
import { closeSheets, confirmDialog, escapeHtml, fmtMinutes, h, icon, iconBtn, sheet, toast } from './ui';

const app = document.getElementById('app')!;
applyTheme();

// Eye-comfort overlays sit above everything (pointer-events: none).
document.body.append(h('div', { class: 'warm-overlay' }), h('div', { class: 'dim-overlay' }));

type Route = 'library' | 'discover' | 'words' | 'insights';

function nav(active: Route) {
  const tab = (r: Route, label: string, ic: string) =>
    h('a', { href: `#/${r}`, class: `tab ${active === r ? 'on' : ''}`, 'aria-current': active === r ? 'page' : undefined }, icon(ic, 18), h('span', null, label));
  const night = THEMES[effectiveTheme()].dark;
  return h('header', { class: 'topbar' },
    h('a', { href: '#/library', class: 'wordmark', 'aria-label': 'Quire home' }, h('span', { class: 'wm-q' }, 'Q'), 'uire'),
    h('nav', { class: 'tabs-main' }, tab('library', 'Library', 'library'), tab('discover', 'Discover', 'compass'), tab('words', 'Words', 'words'), tab('insights', 'Insights', 'chart')),
    h('div', { class: 'top-tools' },
      iconBtn(night ? 'sun' : 'moon', night ? 'Light theme' : 'Night theme', () => {
        update({ theme: night ? 'paper' : 'night', autoNight: night ? false : settings.autoNight });
        route();
      }),
      iconBtn('type', 'Display & comfort', () => sheet('Display', settingsPanel(), { side: 'right' })),
    ),
  );
}

function page(active: Route, ...content: (Node | null)[]) {
  app.replaceChildren(h('div', { class: `page page-${active}` }, nav(active), h('main', { class: 'main' }, ...content)));
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ library

const ACCEPT = '.epub,.pdf,.mobi,.azw,.azw3,.prc,.cbz,.cbr,.txt,.md,.html,.htm,application/epub+zip,application/pdf,application/x-mobipocket-ebook,application/vnd.comicbook+zip,application/vnd.comicbook-rar';
let filter: 'all' | 'reading' | 'unread' | 'finished' | string = 'all';
let sort: 'recent' | 'title' | 'author' | 'progress' = (localStorage.getItem('quire.sort') as any) || 'recent';
let query = '';

async function libraryView() {
  const books = await allBooks();
  const recent = books.filter((b) => b.lastOpened && !b.finished).sort((a, b) => b.lastOpened! - a.lastOpened!);
  const current = recent[0];

  const hero = current
    ? h('section', { class: 'hero' },
        h('button', { class: 'hero-cover', onclick: () => open(current), 'aria-label': `Continue ${current.title}` }, cover(current, 'lg')),
        h('div', { class: 'hero-text' },
          h('div', { class: 'eyebrow' }, 'Continue reading'),
          h('h1', null, current.title),
          h('div', { class: 'muted' }, current.author),
          h('div', { class: 'hero-progress' }, h('div', { class: 'foot-bar' }, h('span', { style: { width: `${Math.round(current.progress * 100)}%` } })), h('span', null, `${Math.round(current.progress * 100)}%`)),
          h('button', { class: 'btn', onclick: () => open(current) }, 'Resume', icon('next', 16)),
          recent.length > 1 ? h('div', { class: 'also' }, h('span', { class: 'muted small' }, 'Also reading'), ...recent.slice(1, 4).map((b) => h('button', { class: 'also-item', onclick: () => open(b) }, cover(b, 'sm'), h('span', null, b.title)))) : null,
        ),
      )
    : h('section', { class: 'hero hero-empty' },
        h('div', { class: 'hero-text' },
          h('div', { class: 'eyebrow' }, 'Welcome'),
          h('h1', null, 'A quiet place to read.'),
          h('p', { class: 'lede' }, 'Sixteen timeless classics are already on your shelf. Import your own EPUB, PDF, Kindle (DRM-free) or comic files, or discover thousands more free books, children’s stories and comics.'),
        ),
      );

  const collections = [...new Set(books.flatMap((b) => b.collections))].sort();
  const chips = h('div', { class: 'chips' },
    ...([['all', 'All'], ['reading', 'Reading'], ['unread', 'Not started'], ['finished', 'Finished']] as const).map(([v, l]) =>
      h('button', { class: `chip ${filter === v ? 'on' : ''}`, onclick: () => ((filter = v), libraryView()) }, l)),
    ...collections.map((c) => h('button', { class: `chip ${filter === 'c:' + c ? 'on' : ''}`, onclick: () => ((filter = 'c:' + c), libraryView()) }, c)),
  );

  const visible = books
    .filter((b) => {
      if (query && !`${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase())) return false;
      if (filter === 'reading') return b.progress > 0 && !b.finished;
      if (filter === 'unread') return !b.progress && !b.finished;
      if (filter === 'finished') return b.finished;
      if (filter.startsWith('c:')) return b.collections.includes(filter.slice(2));
      return true;
    })
    .sort((a, b) =>
      sort === 'title' ? a.title.localeCompare(b.title)
      : sort === 'author' ? a.author.split(' ').pop()!.localeCompare(b.author.split(' ').pop()!)
      : sort === 'progress' ? b.progress - a.progress
      : (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt));

  const fileInput = h('input', { type: 'file', accept: ACCEPT, multiple: true, hidden: true, onchange: (e: Event) => importFiles((e.target as HTMLInputElement).files) }) as HTMLInputElement;
  const search = h('input', { type: 'search', class: 'input search-lib', placeholder: 'Search your library', value: query, oninput: (e: Event) => ((query = (e.target as HTMLInputElement).value), renderGrid()) }) as HTMLInputElement;
  const sortSel = h('select', { class: 'select', 'aria-label': 'Sort', onchange: (e: Event) => ((sort = (e.target as HTMLSelectElement).value as any), localStorage.setItem('quire.sort', sort), libraryView()) },
    ...([['recent', 'Recent'], ['title', 'Title'], ['author', 'Author'], ['progress', 'Progress']] as const).map(([v, l]) => h('option', { value: v, selected: sort === v }, l)));

  const grid = h('div', { class: 'grid' });
  const renderGrid = () => {
    const list = visible.filter((b) => !query || `${b.title} ${b.author}`.toLowerCase().includes(query.toLowerCase()));
    grid.replaceChildren(...(list.length ? list.map(bookCard) : [h('p', { class: 'muted empty' }, 'No books here yet.')]));
  };
  renderGrid();

  page('library',
    hero,
    h('section', { class: 'shelf' },
      h('div', { class: 'shelf-head' },
        h('h2', null, 'Your library', h('span', { class: 'count' }, String(books.length))),
        h('div', { class: 'shelf-tools' }, search, sortSel, h('button', { class: 'btn', onclick: () => fileInput.click() }, icon('upload', 16), 'Import'), fileInput),
      ),
      chips,
      grid,
    ),
    h('footer', { class: 'foot-note' }, 'Your books, notes and progress stay on this device.'),
  );
  if (document.activeElement === document.body && query) search.focus();
}

function bookCard(b: BookMeta) {
  const pct = Math.round(b.progress * 100);
  const status = b.finished ? 'Finished' : pct ? `${pct}%` : b.source === 'import' ? FORMAT_LABEL[b.format] : 'New';
  return h('article', { class: 'card' },
    h('button', { class: 'card-cover', onclick: () => open(b), 'aria-label': `Open ${b.title}` }, cover(b, 'md'),
      pct && !b.finished ? h('span', { class: 'card-progress' }, h('span', { style: { width: `${pct}%` } })) : null),
    h('div', { class: 'card-meta' },
      h('div', { class: 'card-title-row' },
        h('div', { class: 'card-title', title: b.title }, b.title),
        iconBtn('more', `More options for ${b.title}`, (e) => (e.stopPropagation(), bookMenu(b)), 'card-more')),
      h('div', { class: 'card-sub' }, h('span', null, b.author), h('span', { class: `badge ${b.finished ? 'done' : ''}` }, status)),
    ),
  );
}

async function bookMenu(b: BookMeta) {
  const coll = h('input', { class: 'input', placeholder: 'Add to collection…' }) as HTMLInputElement;
  const body = h('div', { class: 'book-menu' },
    h('div', { class: 'bm-head' }, cover(b, 'sm'), h('div', null, h('strong', null, b.title), h('div', { class: 'muted' }, b.author))),
    b.description ? h('p', { class: 'muted small' }, b.description) : null,
    h('button', { class: 'menu-item', onclick: () => open(b) }, icon('book', 18), b.progress ? 'Continue reading' : 'Start reading'),
    h('button', { class: 'menu-item', onclick: async () => { b.finished = !b.finished; if (!b.finished && b.progress >= 0.99) { b.progress = 0; b.position = undefined; } await db.put('books', b); close(); libraryView(); } }, icon('check', 18), b.finished ? 'Mark as unread' : 'Mark as finished'),
    h('div', { class: 'coll-row' }, coll, h('button', { class: 'btn small', onclick: async () => { const v = coll.value.trim(); if (!v) return; b.collections = [...new Set([...b.collections, v])]; await db.put('books', b); close(); libraryView(); toast(`Added to ${v}`); } }, 'Add')),
    b.collections.length ? h('div', { class: 'chips' }, ...b.collections.map((c) => h('button', { class: 'chip on', title: 'Remove from collection', onclick: async () => { b.collections = b.collections.filter((x) => x !== c); await db.put('books', b); close(); libraryView(); } }, c, ' ×'))) : null,
    h('button', { class: 'menu-item danger', onclick: async () => { if (await confirmDialog(`Remove “${b.title}” and its notes from this device?`)) { await deleteBook(b.id); close(); libraryView(); } } }, icon('trash', 18), 'Remove from library'),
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
  if (location.hash.startsWith('#/library') || !location.hash) libraryView();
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

function open(b: BookMeta) {
  location.hash = `#/read/${encodeURIComponent(b.id)}`;
}

// ------------------------------------------------------------------ words (vocabulary builder)

async function wordsView() {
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
  page('words',
    h('section', { class: 'discover-head' }, h('div', { class: 'eyebrow' }, 'Vocabulary'), h('h1', null, 'Words worth keeping.'),
      h('p', { class: 'lede' }, `${words.length} words collected, ${words.filter((w) => w.mastered).length} mastered.`), seg),
    area,
  );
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
    h('section', { class: 'discover-head' }, h('div', { class: 'eyebrow' }, 'Insights'), h('h1', null, minsToday >= goal ? 'Goal reached today.' : 'A little every day.')),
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
    if (!book) return void (location.hash = '#/library');
    document.body.classList.add('reading');
    paintBars();
    await openReader(book, app, () => {
      document.body.classList.remove('reading');
      paintBars();
      if (location.hash.startsWith('#/read/')) location.hash = '#/library';
      else route();
    });
    return;
  }
  document.body.classList.remove('reading');
  if (hash.startsWith('#/discover')) discoverView(page, open);
  else if (hash.startsWith('#/words')) wordsView();
  else if (hash.startsWith('#/insights')) insightsView();
  else libraryView();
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
  if (location.hash && !location.hash.startsWith('#/library')) {
    location.hash = '#/library';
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
  route();
  paintBars();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => undefined);
  if ('serviceWorker' in navigator && import.meta.env.PROD && !(window as any).Capacitor?.isNativePlatform?.()) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
})();
