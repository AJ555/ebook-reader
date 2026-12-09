// Tiny promise wrapper around IndexedDB. Everything stays on the device.

export type Format = 'epub' | 'pdf' | 'txt' | 'html' | 'mobi' | 'cbz' | 'cbr';

export interface Position {
  chapter: number; // spine index (or page index for PDF)
  offset: number; // character offset inside the chapter (0 for PDF)
}

export interface BookMeta {
  id: string;
  title: string;
  author: string;
  format: Format;
  addedAt: number;
  lastOpened?: number;
  progress: number; // 0..1
  position?: Position;
  finished?: boolean;
  collections: string[];
  source: 'import' | 'classic' | 'gutenberg' | 'standard' | 'archive' | 'wikisource' | 'opds' | 'web';
  sourceUrl?: string; // where it came from (for 'web' sources)
  rating?: number; // 1..5, given when finished
  finishedAt?: number;
  startedAt?: number;
  gid?: number;
  url?: string; // for bundled classics the file is fetched on first open
  hasFile: boolean;
  coverUrl?: string; // data URL for imported books with an embedded cover
  description?: string;
  language?: string;
  readingMs?: number;
  orientation?: 'landscape' | 'portrait'; // per-book screen lock
  rotateHinted?: boolean;
  fileSig?: string; // name + size of an imported file, to spot it again
  chapterLabel?: string; // where the reader is, for the home screen
  minutesLeft?: number; // estimated time left in the book
}

export interface Annotation {
  id: string;
  bookId: string;
  kind: 'highlight' | 'bookmark';
  chapter: number;
  start: number;
  end: number;
  text: string;
  note?: string;
  color?: 'yellow' | 'rose' | 'sage' | 'sky';
  createdAt: number;
}

export interface VocabWord {
  id: string;
  word: string;
  context: string;
  bookId: string;
  bookTitle: string;
  definition?: string;
  createdAt: number;
  mastered?: boolean;
}

export interface DayStat {
  date: string; // YYYY-MM-DD
  ms: number;
  pages: number;
}

const DB_NAME = 'quire';
const DB_VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('books', { keyPath: 'id' });
      db.createObjectStore('files');
      const a = db.createObjectStore('annotations', { keyPath: 'id' });
      a.createIndex('bookId', 'bookId');
      db.createObjectStore('vocab', { keyPath: 'id' });
      db.createObjectStore('stats', { keyPath: 'date' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export const db = {
  async all<T>(name: string): Promise<T[]> {
    return wrap((await store(name)).getAll()) as Promise<T[]>;
  },
  async get<T>(name: string, key: string): Promise<T | undefined> {
    return wrap((await store(name)).get(key)) as Promise<T | undefined>;
  },
  async put(name: string, value: unknown, key?: string) {
    const s = await store(name, 'readwrite');
    return wrap(key === undefined ? s.put(value) : s.put(value, key));
  },
  async del(name: string, key: string) {
    return wrap((await store(name, 'readwrite')).delete(key));
  },
  async byBook(bookId: string): Promise<Annotation[]> {
    const s = await store('annotations');
    return wrap(s.index('bookId').getAll(bookId)) as Promise<Annotation[]>;
  },
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export async function addReadingTime(ms: number, pages: number) {
  const date = today();
  const cur = (await db.get<DayStat>('stats', date)) ?? { date, ms: 0, pages: 0 };
  cur.ms += ms;
  cur.pages += pages;
  await db.put('stats', cur);
}
