// "X-Ray": the people, places and terms that recur through a book, found by
// looking for capitalised words that are not merely sentence openers.
import type { ReflowBook } from '../formats';

const STOP = new Set(
  `I A The An And But Or If In On At To Of For By With From As It Its He She They We You His Her Their Our Your This That These Those There Here Then When Where What Which Who Whom Why How Not No Yes Mr Mrs Miss Ms Dr Sir Madam Lady Lord Chapter Book Part Volume Act Scene Letter Project Gutenberg Gutenberg-tm License Literary Archive Foundation United States Ebook EBook Oh O Well Now So Yet Nor All Some Any Each Every One Two Three Upon After Before While Though Although Because Since Until Unless Do Did Does Is Was Were Be Been Am Are Have Had Has Shall Will Would Should Could May Might Must Can Let Thou Thee Thy Thine Ye Ah Alas Indeed Perhaps Good God Heaven English French Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April June July August September October November December Christmas Lordship Ladyship Majesty`
    .split(/\s+/),
);

export interface XrayTerm {
  name: string;
  count: number;
  bins: number[]; // occurrences across 40 slices of the book
}

export function xray(book: ReflowBook, limit = 40): XrayTerm[] {
  const counts = new Map<string, { n: number; starts: number; pos: number[] }>();
  const re = /(^|[^\p{L}])(\p{Lu}[\p{Ll}’']+(?:\s\p{Lu}[\p{Ll}]+)?)/gu;
  for (const ch of book.chapters) {
    const t = ch.text;
    // ignore Gutenberg licence boilerplate
    if (/PROJECT GUTENBERG/i.test(t.slice(0, 400)) && t.length < 30000 && /license/i.test(t)) continue;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const word = m[2].replace(/[’']s$/, '');
      const first = word.split(' ')[0];
      if (STOP.has(first) || first.length < 3) continue;
      const idx = m.index + m[1].length;
      const prev = t.slice(Math.max(0, idx - 3), idx);
      const sentenceStart = /[.!?"“”‘’:;—]\s*$/.test(prev) || /^\s*$/.test(prev) || idx === 0;
      const e = counts.get(word) ?? { n: 0, starts: 0, pos: [] };
      e.n++;
      if (sentenceStart) e.starts++;
      e.pos.push(ch.start + idx);
      counts.set(word, e);
    }
  }
  // Merge two-word names into their parts' totals but keep both visible.
  const out: XrayTerm[] = [];
  for (const [name, e] of counts) {
    if (e.n < 4) continue;
    if (e.starts / e.n > 0.6) continue; // mostly sentence-initial: probably not a name
    const bins = new Array(40).fill(0);
    for (const p of e.pos) bins[Math.min(39, Math.floor((p / book.totalChars) * 40))]++;
    out.push({ name, count: e.n, bins });
  }
  out.sort((a, b) => b.count - a.count);
  return out.slice(0, limit);
}
