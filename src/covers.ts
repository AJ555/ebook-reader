// Generated typographic covers: one calm, consistent look across the shelf.
import { h } from './ui';
import type { BookMeta } from './db';

const PALETTE = [
  ['#b4654a', '#f3e6d6'], // terracotta
  ['#5f7466', '#eef0e6'], // sage
  ['#4f5d78', '#e9ecf3'], // slate
  ['#c19a4b', '#2d2618'], // ochre
  ['#7a4f63', '#f2e5ea'], // plum
  ['#2f4a43', '#e3ece6'], // forest
  ['#2b2a33', '#e9e2d4'], // ink
  ['#a8826a', '#fbf3ea'], // clay
  ['#6e7f8f', '#f0f3f6'], // fog
];

function hash(s: string) {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
}

export function cover(book: Pick<BookMeta, 'title' | 'author' | 'coverUrl'>, size: 'sm' | 'md' | 'lg' = 'md') {
  if (book.coverUrl) {
    return h('div', { class: `cover cover-${size} cover-img` }, h('img', { src: book.coverUrl, alt: '', loading: 'lazy' }));
  }
  const n = hash(book.title + book.author);
  const [bg, fg] = PALETTE[n % PALETTE.length];
  const motif = n % 4;
  const title = book.title.replace(/\s*[;:].*$/, '');
  const len = title.length;
  const fs = len > 40 ? 0.62 : len > 26 ? 0.74 : len > 14 ? 0.9 : 1.08;
  return h('div', { class: `cover cover-${size} motif-${motif}`, style: { '--cbg': bg, '--cfg': fg, '--cfs': String(fs) } as any },
    h('div', { class: 'cover-motif' }),
    h('div', { class: 'cover-title' }, title),
    h('div', { class: 'cover-author' }, book.author),
  );
}
