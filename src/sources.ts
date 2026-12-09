// Free, legal catalogues: Project Gutenberg, Standard Ebooks, the Internet
// Archive's Children's Library, Wikisource, StoryWeaver (Pratham Books), a
// hand-picked shelf of classic comic strips, any OPDS catalogue, and links.
import { download, gutenbergFetch, type RemoteBook } from './books';
import { cachedJson, get, getJson, getText } from './net';
import { globalStorybooks } from './storybooks';
import { webPageBook } from './webstory';

export interface Item {
  key: string;
  title: string;
  author: string;
  cover?: string;
  summary?: string;
  subjects?: string[];
  note?: string; // small line under the title, e.g. "1905 · Comic strip"
  owned?: boolean;
  /** Add to the library. */
  remote?: RemoteBook;
  /** Or: a page to open on the provider's site (books that need their sign-in). */
  external?: string;
  /** Library id, to check whether it is already on the shelf. */
  id: string;
}

export interface Page {
  items: Item[];
  next?: () => Promise<Page>;
}

export interface Shelf {
  id: string;
  label: string;
  load: (q?: string) => Promise<Page>;
}

export interface Source {
  id: string;
  name: string;
  blurb: string;
  searchable: boolean;
  shelves: Shelf[];
  search?: (q: string) => Promise<Page>;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const personName = (s: string) => clean((s || 'Unknown').split(', ').reverse().join(' ').replace(/\s*\(.*?\)\s*/g, ' '));

// ---------------------------------------------------------------- Project Gutenberg

function gutendexPage(url: string, collections?: string[]): Promise<Page> {
  return cachedJson('gx', url, 3, () => getJson(url, { timeout: 90000 })).then((d: any) => ({
    items: (d.results as any[])
      .filter((g) => g.formats?.['application/epub+zip'] && g.media_type !== 'Sound')
      .map((g) => {
        const author = personName(g.authors?.[0]?.name ?? 'Unknown');
        const cover = g.formats?.['image/jpeg'];
        return {
          key: `pg-${g.id}`,
          id: `pg-${g.id}`,
          title: g.title,
          author,
          cover,
          summary: g.summaries?.[0],
          subjects: (g.subjects ?? []).slice(0, 6).map((s: string) => s.split(' -- ')[0]),
          note: `${(g.download_count ?? 0).toLocaleString()} downloads`,
          remote: {
            id: `pg-${g.id}`, title: g.title, author, source: 'gutenberg', format: 'epub', gid: g.id, coverUrl: cover, collections,
            description: g.summaries?.[0], fetch: () => gutenbergFetch(g.id),
          },
        } satisfies Item;
      }),
    next: d.next ? () => gutendexPage(d.next, collections) : undefined,
  }));
}

const GX = 'https://gutendex.com/books/';
const gx = (params: Record<string, string>, collections?: string[]) => () => gutendexPage(`${GX}?${new URLSearchParams(params)}`, collections);

// Indian tales, myths and classics on Gutenberg (public domain translations and retellings).
const INDIAN_IDS = [62514, 7518, 51880, 7128, 31209, 37708, 6145, 36696, 2400, 11310, 47228, 40588, 13268, 73417];

export const gutenberg: Source = {
  id: 'gutenberg',
  name: 'Project Gutenberg',
  blurb: '75,000 public-domain classics, free to download and keep.',
  searchable: true,
  search: (q) => gutendexPage(`${GX}?${new URLSearchParams({ search: q })}`),
  shelves: [
    { id: 'popular', label: 'Popular', load: gx({ languages: 'en' }) },
    { id: 'children', label: 'Children', load: gx({ topic: 'children', languages: 'en' }, ['Kids']) },
    { id: 'picture', label: 'Picture books', load: gx({ topic: 'picture books' }, ['Kids']) },
    { id: 'indian', label: 'Indian tales', load: gx({ ids: INDIAN_IDS.join(',') }, ['Indian tales']) },
    { id: 'fairy', label: 'Fairy tales', load: gx({ topic: 'fairy tales' }, ['Kids']) },
    { id: 'adventure', label: 'Adventure', load: gx({ topic: 'adventure', languages: 'en' }) },
    { id: 'mystery', label: 'Mystery', load: gx({ topic: 'detective', languages: 'en' }) },
    { id: 'scifi', label: 'Science fiction', load: gx({ topic: 'science fiction', languages: 'en' }) },
    { id: 'poetry', label: 'Poetry', load: gx({ topic: 'poetry', languages: 'en' }) },
    { id: 'philosophy', label: 'Philosophy', load: gx({ topic: 'philosophy', languages: 'en' }) },
    { id: 'hindi', label: 'Other languages', load: gx({ languages: 'fr,de,es,it,pt,hi,bn' }) },
  ],
};

// ---------------------------------------------------------------- Standard Ebooks

const SE = 'https://standardebooks.org';

function parseSeList(html: string): Item[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('li[typeof="schema:Book"]')).map((li) => {
    const path = li.getAttribute('about')!; // /ebooks/author/title[/illustrator]
    const title = clean(li.querySelector('[property="schema:name"]')?.textContent || 'Untitled');
    const author = clean(li.querySelector('.author [property="schema:name"]')?.textContent || 'Unknown');
    const img = li.querySelector('img')?.getAttribute('src');
    const id = `se:${path.replace(/^\/ebooks\//, '')}`;
    return {
      key: id, id, title, author,
      cover: img ? SE + img : undefined,
      note: 'Standard Ebooks · carefully typeset',
      remote: {
        id, title, author, source: 'standard', format: 'epub', coverUrl: img ? SE + img : undefined, sourceUrl: SE + path,
        fetch: () => seDownload(path),
      },
    } satisfies Item;
  });
}

/** Standard Ebooks hands out a short-lived download token on a redirect page. */
async function seDownload(path: string): Promise<Blob> {
  const page = await getText(SE + path);
  const href = page.match(/href="([^"]+\/downloads\/[^"]+?\.epub)"/)?.[1] ?? page.match(/href="([^"]+\.epub)"/)?.[1];
  if (!href) throw new Error('Could not find the EPUB on Standard Ebooks.');
  const url = href.startsWith('http') ? href : SE + href;
  const r = await get(url, { timeout: 180000 });
  const type = r.headers.get('content-type') || '';
  if (type.includes('epub') || type.includes('zip') || type.includes('octet')) return r.blob();
  const html = await r.text();
  const token = html.match(/url=([^"]*download-token=[^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  if (!token) throw new Error('Standard Ebooks did not offer a download. Try again in a moment.');
  return download(token.startsWith('http') ? token : SE + token);
}

function sePage(url: string): Promise<Page> {
  return cachedJson('se', url, 2, async () => getText(url)).then((html: string) => {
    const items = parseSeList(html);
    const u = new URL(url);
    const page = Number(u.searchParams.get('page') || 1);
    const hasNext = html.includes(`page=${page + 1}`);
    u.searchParams.set('page', String(page + 1));
    return { items, next: hasNext && items.length ? () => sePage(u.toString()) : undefined };
  });
}

const seShelf = (id: string, label: string, path: string): Shelf => ({ id, label, load: () => sePage(`${SE}${path}${path.includes('?') ? '&' : '?'}per-page=24`) });

export const standardEbooks: Source = {
  id: 'standard',
  name: 'Standard Ebooks',
  blurb: 'Public-domain classics, beautifully typeset and proofread by volunteers.',
  searchable: true,
  search: (q) => sePage(`${SE}/ebooks?${new URLSearchParams({ query: q, 'per-page': '24' })}`),
  shelves: [
    seShelf('popular', 'Popular', '/ebooks?sort=popularity'),
    seShelf('new', 'Newest', '/ebooks?sort=default'),
    seShelf('childrens', 'Children', '/subjects/childrens?sort=popularity'),
    seShelf('fiction', 'Fiction', '/subjects/fiction?sort=popularity'),
    seShelf('mystery', 'Mystery', '/subjects/mystery?sort=popularity'),
    seShelf('scifi', 'Science fiction', '/subjects/science-fiction?sort=popularity'),
    seShelf('fantasy', 'Fantasy', '/subjects/fantasy?sort=popularity'),
    seShelf('shorts', 'Short stories', '/subjects/shorts?sort=popularity'),
    seShelf('poetry', 'Poetry', '/subjects/poetry?sort=popularity'),
    seShelf('philosophy', 'Philosophy', '/subjects/philosophy?sort=popularity'),
  ],
};

// ---------------------------------------------------------------- Internet Archive

const IA = 'https://archive.org';

/** The best file of an Internet Archive item to read: comic archive or PDF, smallest first. */
async function iaFile(id: string): Promise<{ url: string; size: number; format: 'cbz' | 'cbr' | 'pdf' | 'epub' }> {
  const d = await getJson(`${IA}/metadata/${encodeURIComponent(id)}`);
  const files: any[] = d.files ?? [];
  const cands = files
    .map((f) => {
      const n: string = f.name;
      const fmt = f.format as string;
      const kind = /\.cbz$/i.test(n) || fmt === 'Comic Book ZIP' ? 'cbz' : /\.cbr$/i.test(n) || fmt === 'Comic Book RAR' ? 'cbr' : /\.pdf$/i.test(n) && !/_text\.pdf$|_bw\.pdf$/i.test(n) && fmt !== 'Additional Text PDF' ? 'pdf' : null;
      return kind ? { url: `${IA}/download/${encodeURIComponent(id)}/${n.split('/').map(encodeURIComponent).join('/')}`, size: Number(f.size || 0), format: kind as 'cbz' | 'cbr' | 'pdf' } : null;
    })
    .filter(Boolean) as { url: string; size: number; format: 'cbz' | 'cbr' | 'pdf' }[];
  if (!cands.length) throw new Error('This item has no readable file.');
  cands.sort((a, b) => a.size - b.size);
  return cands[0];
}

function iaRemote(id: string, title: string, author: string, collections: string[], description?: string): RemoteBook {
  return {
    id: `ia:${id}`, title, author, source: 'archive', coverUrl: `${IA}/services/img/${id}`, collections, description, sourceUrl: `${IA}/details/${id}`,
    fetch: async () => download((await iaFile(id)).url),
  };
}

function iaSearch(q: string, collections: string[], page = 1): Promise<Page> {
  const url = `${IA}/advancedsearch.php?${new URLSearchParams({ q, 'fl[]': 'identifier', rows: '36', page: String(page), output: 'json', 'sort[]': 'downloads desc' })}&fl[]=title&fl[]=creator&fl[]=year&fl[]=description`;
  return cachedJson('ia', url, 3).then((d: any) => {
    const docs: any[] = d.response?.docs ?? [];
    return {
      items: docs.map((x) => {
        const author = personName(Array.isArray(x.creator) ? x.creator[0] : x.creator || 'Unknown');
        const title = clean(String(x.title || x.identifier));
        const desc = clean(String(Array.isArray(x.description) ? x.description[0] : x.description || '').replace(/<[^>]+>/g, ' ')).slice(0, 500);
        return {
          key: `ia:${x.identifier}`, id: `ia:${x.identifier}`, title, author, cover: `${IA}/services/img/${x.identifier}`,
          note: [x.year, 'Internet Archive'].filter(Boolean).join(' · '), summary: desc || undefined,
          remote: iaRemote(x.identifier, title, author, collections, desc),
        } satisfies Item;
      }),
      next: (d.response?.numFound ?? 0) > page * 36 ? () => iaSearch(q, collections, page + 1) : undefined,
    };
  });
}

const kidsQ = (extra = '') => `collection:iacl AND mediatype:texts${extra ? ` AND (${extra})` : ''}`;

export const childrensLibrary: Source = {
  id: 'iacl',
  name: 'Children’s Library',
  blurb: 'Illustrated children’s books from the Internet Archive’s Children’s Library, scanned from library collections. Public domain.',
  searchable: true,
  search: (q) => iaSearch(kidsQ(q.replace(/[():"]/g, ' ')), ['Kids']),
  shelves: [
    { id: 'popular', label: 'Most read', load: () => iaSearch(kidsQ(), ['Kids']) },
    { id: 'picture', label: 'Picture books', load: () => iaSearch(kidsQ('subject:"picture books" OR subject:"Picture books for children" OR subject:"Illustrated children\'s books"'), ['Kids']) },
    { id: 'fairy', label: 'Fairy tales', load: () => iaSearch(kidsQ('subject:"fairy tales" OR title:"fairy"'), ['Kids']) },
    { id: 'rhymes', label: 'Nursery rhymes', load: () => iaSearch(kidsQ('subject:"nursery rhymes" OR title:"rhymes"'), ['Kids']) },
    { id: 'animals', label: 'Animals', load: () => iaSearch(kidsQ('subject:animals'), ['Kids']) },
    { id: 'india', label: 'India', load: () => iaSearch(kidsQ('subject:india OR title:india OR title:indian'), ['Kids', 'Indian tales']) },
  ],
};

// A hand-picked shelf of comic strips published in 1930 or earlier, which are
// in the public domain in the US. (Open comic searches on the Internet Archive
// are full of copyrighted uploads, so Quire does not offer one.)
const COMICS: { id: string; title: string; author: string; year: string; blurb: string }[] = [
  { id: 'LittleNemo1905-14FromWinsorMccayAsCbz', title: 'Little Nemo in Slumberland (1905–1914)', author: 'Winsor McCay', year: '1905–14', blurb: 'Every night little Nemo dreams his way into Slumberland — the most beautiful newspaper comic ever drawn. Large file (about 70 MB).' },
  { id: 'LITTLENEMO19241927WinsorMcCay', title: 'Little Nemo (1924–1927)', author: 'Winsor McCay', year: '1924–27', blurb: 'McCay’s return to Slumberland in the 1920s. Large file (about 50 MB).' },
  { id: 'DreamsOfTheRarebitFiend_201804', title: 'Dreams of the Rarebit Fiend', author: 'Winsor McCay', year: '1905', blurb: 'Grown-ups eat cheese on toast before bed and suffer gloriously strange nightmares.' },
  { id: 'BusterBrownhisd00Outc', title: 'Buster Brown, His Dog Tige and Their Troubles', author: 'R. F. Outcault', year: '1904', blurb: 'The mischief of Buster Brown and his grinning dog Tige, from the creator of the Yellow Kid.' },
  { id: 'BringingUpFatherSeries1', title: 'Bringing Up Father, Series 1', author: 'George McManus', year: '1919', blurb: 'Jiggs strikes it rich but only wants corned beef and cabbage with his old pals; Maggie has other ideas.' },
  { id: 'foxy-grandpa-flip-flaps', title: 'Foxy Grandpa Flip Flaps', author: 'Carl E. Schultze (“Bunny”)', year: '1905', blurb: 'Two boys keep trying to prank their grandfather. He is always one step ahead.' },
  { id: 'foxy-grandpa-shows-the-boys-up-to-date-sports', title: 'Foxy Grandpa Shows the Boys Up-to-Date Sports', author: 'Carl E. Schultze (“Bunny”)', year: '1908', blurb: 'More foxy tricks, this time on the sports field.' },
  { id: 'bcassinevoyage00pincuoft', title: 'Bécassine voyage', author: 'J. P. Pinchon & Caumery', year: '1921', blurb: 'The kind-hearted Breton maid Bécassine travels to America. In French.' },
];

export const comics: Source = {
  id: 'comics',
  name: 'Classic comics',
  blurb: 'Comic strips from 1930 or earlier — public domain in the US. Read anywhere, zoom with a pinch or double-tap.',
  searchable: false,
  shelves: [
    {
      id: 'strips', label: 'Golden comic strips', load: async () => ({
        items: COMICS.map((c) => ({
          key: `ia:${c.id}`, id: `ia:${c.id}`, title: c.title, author: c.author, cover: `${IA}/services/img/${c.id}`, note: `${c.year} · Comic`, summary: c.blurb,
          remote: { ...iaRemote(c.id, c.title, c.author, ['Comics'], c.blurb), format: 'cbz' },
        })),
      }),
    },
  ],
};

// ---------------------------------------------------------------- StoryWeaver (Pratham Books)

const SW = 'https://storyweaver.org.in';
export const SW_LANGS = ['English', 'Hindi', 'Bengali', 'Marathi', 'Tamil', 'Telugu', 'Kannada', 'Gujarati', 'Malayalam', 'Odia', 'Punjabi', 'Urdu'];

function swPage(params: Record<string, string>, page = 1): Promise<Page> {
  const lang = localStorage.getItem('quire.swLang') || 'English';
  const qs = new URLSearchParams({ page: String(page), per_page: '24', ...params });
  qs.append('languages[]', lang);
  const url = `${SW}/api/v1/books-search?${qs}`;
  return cachedJson('sw', url, 2).then((d: any) => ({
    items: (d.data ?? []).map((b: any) => {
      const sizes = b.coverImage?.sizes ?? [];
      return {
        key: `sw:${b.slug}`, id: `sw:${b.slug}`, title: clean(b.title), author: (b.authors ?? []).map((a: any) => a.name).join(', ') || 'StoryWeaver',
        cover: (sizes[2] ?? sizes[0])?.url, note: `Level ${b.level} · ${b.language}`, summary: b.description,
        external: `${SW}/en/stories/${b.slug}`,
      } satisfies Item;
    }),
    next: (d.metadata?.totalPages ?? 0) > page ? () => swPage(params, page + 1) : undefined,
  }));
}

export const storyWeaver: Source = {
  id: 'storyweaver',
  name: 'StoryWeaver',
  blurb: 'Thousands of free, illustrated Indian children’s stories from Pratham Books, in English and many Indian languages (CC BY). Reading and downloading need a free StoryWeaver account: open a story there, download the PDF or ePub, then open it with Quire.',
  searchable: true,
  search: (q) => swPage({ query: q }),
  shelves: [
    { id: 'picks', label: 'Editor’s picks', load: () => swPage({ sort: 'Most Read', 'reading_levels[]': '1' }) },
    { id: 'popular', label: 'Most read', load: () => swPage({ sort: 'Most Read' }) },
    { id: 'folk', label: 'Folktales', load: () => swPage({ query: 'folktale' }) },
    { id: 'tenali', label: 'Tenali Rama', load: () => swPage({ query: 'Tenali' }) },
    { id: 'birbal', label: 'Akbar & Birbal', load: () => swPage({ query: 'Birbal' }) },
    { id: 'panchatantra', label: 'Panchatantra', load: () => swPage({ query: 'Panchatantra' }) },
    { id: 'jataka', label: 'Jataka', load: () => swPage({ query: 'Jataka' }) },
    { id: 'science', label: 'Science', load: () => swPage({ query: 'science' }) },
  ],
};

// ---------------------------------------------------------------- Wikisource

const WS = 'https://en.wikisource.org';

function wsItem(title: string, snippet?: string): Item {
  const id = `ws:${title}`;
  return {
    key: id, id, title, author: 'Wikisource', note: 'Wikisource', summary: snippet,
    remote: {
      id, title, author: 'Unknown author', source: 'wikisource', format: 'epub', sourceUrl: `${WS}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      fetch: () => download(`https://ws-export.wmcloud.org/?${new URLSearchParams({ lang: 'en', page: title, format: 'epub-3', fonts: '' })}`),
    },
  };
}

function wsSearch(q: string, offset = 0): Promise<Page> {
  const url = `${WS}/w/api.php?${new URLSearchParams({ action: 'query', list: 'search', srsearch: q, srnamespace: '0', srlimit: '30', sroffset: String(offset), format: 'json', origin: '*' })}`;
  return cachedJson('ws', url, 3).then((d: any) => ({
    // Subpages are chapters of a bigger work: show works only.
    items: (d.query?.search ?? []).filter((r: any) => !r.title.includes('/')).map((r: any) => wsItem(r.title, clean(String(r.snippet).replace(/<[^>]+>/g, '')))),
    next: d.continue ? () => wsSearch(q, d.continue.sroffset) : undefined,
  }));
}

const WS_INDIA = ['The Panchatantra (Purnabhadra\'s Recension of 1199 CE)', 'Gitanjali', 'The Gardener', 'The Crescent Moon', 'Stray Birds', 'The Home and the World', 'Shakuntala (Ryder)', 'The Hitopadesa', 'The Ramayana', 'Indian Fairy Tales', 'Folk-Tales of Bengal'];

export const wikisource: Source = {
  id: 'wikisource',
  name: 'Wikisource',
  blurb: 'The free library of source texts — poetry, plays, speeches and translations — as EPUBs made on the fly.',
  searchable: true,
  search: (q) => wsSearch(q),
  shelves: [
    { id: 'india', label: 'Indian classics', load: async () => ({ items: WS_INDIA.map((t) => wsItem(t)) }) },
    { id: 'poetry', label: 'Poetry', load: () => wsSearch('poems incategory:Poetry') },
    { id: 'plays', label: 'Plays', load: () => wsSearch('play incategory:Plays') },
  ],
};

// ---------------------------------------------------------------- OPDS catalogues

export interface OpdsCatalog {
  name: string;
  url: string;
}
const OPDS_KEY = 'quire.opds';
export const PRESET_OPDS: OpdsCatalog[] = [{ name: 'Project Gutenberg (OPDS)', url: 'https://www.gutenberg.org/ebooks.opds/' }];
export const opdsCatalogs = (): OpdsCatalog[] => [...PRESET_OPDS, ...JSON.parse(localStorage.getItem(OPDS_KEY) || '[]')];
export function addOpdsCatalog(c: OpdsCatalog) {
  const mine: OpdsCatalog[] = JSON.parse(localStorage.getItem(OPDS_KEY) || '[]');
  mine.push(c);
  localStorage.setItem(OPDS_KEY, JSON.stringify(mine));
}
export function removeOpdsCatalog(url: string) {
  const mine: OpdsCatalog[] = JSON.parse(localStorage.getItem(OPDS_KEY) || '[]');
  localStorage.setItem(OPDS_KEY, JSON.stringify(mine.filter((c) => c.url !== url)));
}

const ACQ_TYPES = ['application/epub+zip', 'application/pdf', 'application/x-mobipocket-ebook', 'application/vnd.comicbook+zip', 'application/x-cbz', 'application/vnd.comicbook-rar', 'application/x-cbr', 'text/plain'];

export interface OpdsFeed extends Page {
  title: string;
  /** Navigation entries (sub-catalogues). */
  links: { title: string; url: string; summary?: string }[];
  search?: (q: string) => Promise<OpdsFeed>;
}

export async function opdsFeed(url: string, auth?: string): Promise<OpdsFeed> {
  const headers: Record<string, string> = { accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.5' };
  if (auth) headers.authorization = `Basic ${btoa(auth)}`;
  const xml = await getText(url, { headers });
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This address is not an OPDS catalogue.');
  const abs = (h: string | null) => (h ? new URL(h, url).toString() : '');
  const feedTitle = clean(doc.querySelector('feed > title')?.textContent || 'Catalogue');
  const items: Item[] = [];
  const links: OpdsFeed['links'] = [];
  for (const e of Array.from(doc.getElementsByTagName('entry'))) {
    const title = clean(e.getElementsByTagName('title')[0]?.textContent || 'Untitled');
    const author = clean(e.querySelector('author > name')?.textContent || 'Unknown author');
    const summary = clean((e.getElementsByTagName('summary')[0] ?? e.getElementsByTagName('content')[0])?.textContent || '').slice(0, 600);
    const ls = Array.from(e.getElementsByTagName('link'));
    const acq = ls
      .filter((l) => (l.getAttribute('rel') || '').includes('acquisition') && ACQ_TYPES.includes((l.getAttribute('type') || '').split(';')[0]))
      .sort((a, b) => ACQ_TYPES.indexOf(a.getAttribute('type')!.split(';')[0]) - ACQ_TYPES.indexOf(b.getAttribute('type')!.split(';')[0]))[0];
    const img = ls.find((l) => /opds-spec.org\/image(\/thumbnail)?$/.test(l.getAttribute('rel') || ''));
    if (acq) {
      const href = abs(acq.getAttribute('href'));
      const id = `opds:${clean(e.getElementsByTagName('id')[0]?.textContent || href)}`;
      items.push({
        key: id, id, title, author, summary: summary || undefined, cover: img ? abs(img.getAttribute('href')) : undefined, note: feedTitle,
        remote: { id, title, author, source: 'opds', description: summary, coverUrl: img ? abs(img.getAttribute('href')) : undefined, sourceUrl: href, fetch: () => download(href, auth ? { headers } : undefined) },
      });
    } else {
      const nav = ls.find((l) => /opds-catalog|atom\+xml/.test(l.getAttribute('type') || '') && l.getAttribute('rel') !== 'self');
      if (nav) links.push({ title, url: abs(nav.getAttribute('href')), summary: summary || undefined });
    }
  }
  const feedLinks = Array.from(doc.querySelectorAll('feed > link'));
  const next = feedLinks.find((l) => l.getAttribute('rel') === 'next');
  const searchLink = feedLinks.find((l) => l.getAttribute('rel') === 'search');
  let search: OpdsFeed['search'];
  if (searchLink) {
    const href = abs(searchLink.getAttribute('href'));
    const type = searchLink.getAttribute('type') || '';
    search = async (q: string) => {
      let template = href;
      if (type.includes('opensearchdescription')) {
        const os = new DOMParser().parseFromString(await getText(href, { headers }), 'application/xml');
        template = abs(Array.from(os.getElementsByTagName('Url')).find((u) => (u.getAttribute('type') || '').includes('atom'))?.getAttribute('template') ?? null);
      }
      return opdsFeed(template.replace(/\{searchTerms\}/g, encodeURIComponent(q)).replace(/\{[^}]+\?\}/g, ''), auth);
    };
  }
  return { title: feedTitle, items, links, next: next ? () => opdsFeed(abs(next.getAttribute('href')), auth) : undefined, search };
}

// ---------------------------------------------------------------- a direct link

export function linkItem(url: string, onProgress?: (msg: string) => void): Item {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'Book').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const id = `web:${url}`;
  const remote: RemoteBook = {
    id,
    title: name || 'Book',
    author: 'Unknown author',
    source: 'web',
    sourceUrl: url,
    fetch: async () => {
      const b = await download(url);
      if (!/html/i.test(b.type) && !/^\s*<(!doctype html|html)/i.test(await b.slice(0, 200).text())) return b;
      // A web page, not a book file: save its text (and any stories it links to) as a book.
      onProgress?.('Saving page…');
      const book = await webPageBook(url, { follow: true, progress: (d, t) => onProgress?.(`Saving stories ${d}/${t}…`) });
      remote.title = book.title;
      remote.author = book.author;
      return book.blob;
    },
  };
  return { key: id, id, title: remote.title, author: remote.author, remote };
}

export const SOURCES: Source[] = [gutenberg, standardEbooks, childrensLibrary, storyWeaver, globalStorybooks, comics, wikisource];
