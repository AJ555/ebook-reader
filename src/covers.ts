// Generated covers: an illustrated landscape with the title set in spaced
// capitals, so books without artwork still look like a set.
import { landscape } from './art';
import type { BookMeta } from './db';
import { h } from './ui';

export function cover(book: Pick<BookMeta, 'title' | 'author' | 'coverUrl'>, size: 'sm' | 'md' | 'lg' = 'md') {
  if (book.coverUrl) {
    return h('div', { class: `cover cover-${size} cover-img` }, h('img', { src: book.coverUrl, alt: '', loading: 'lazy', decoding: 'async' }));
  }
  const title = book.title.replace(/\s*[;:].*$/, '').replace(/^(The|A|An) (.{3,})$/i, (_, a, b) => `${a} ${b}`);
  const { svg, palette } = landscape(book.title + '|' + book.author);
  const len = title.length;
  const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
  // Shrink for long titles, and so the longest word fits on one line.
  const fs = Math.max(0.4, Math.min(len > 42 ? 0.6 : len > 28 ? 0.72 : len > 16 ? 0.86 : 1, 10.2 / longest));
  const author = book.author && book.author !== 'Unknown' ? book.author.replace(/,.*$/, '') : '';
  return h('div', { class: `cover cover-${size} cover-art`, style: { '--cfg': palette.ink, '--cfs': String(fs) } as any },
    h('div', { class: 'cover-pic', html: svg }),
    h('div', { class: 'cover-title' }, title),
    author ? h('div', { class: 'cover-author' }, author) : null,
  );
}
