// Paginated rendering for reflowable books using CSS multi-column layout.
// One chapter is laid out at a time; a page is one column (or two, side by
// side, in spread mode) and turning a page is a translateX on the flow.
import type { Annotation, Position } from '../db';
import { idPrefix, offsetOfNode, type ReflowBook } from '../formats';
import { FONTS, settings } from '../settings';
import type { Engine, SearchHit, TocEntry } from './engine';
import { rangeFor, unwrap, wrapOffsets } from './text';

const CHARS_PER_LOCATION = 150;
const MARGINS = [14, 24, 40, 60, 88];

export class ReflowEngine implements Engine {
  readonly kind = 'reflow' as const;
  spread = false;
  sheet: HTMLElement;
  viewport: HTMLElement;
  flow: HTMLElement;
  chapter = -1;
  page = 0;
  pageStarts: number[] = [0];
  private step_ = 0;
  private rendered = false;

  constructor(
    public book: ReflowBook,
    private stage: HTMLElement,
    private annotations: () => Annotation[],
  ) {
    this.sheet = document.createElement('div');
    this.sheet.className = 'sheet-page';
    this.viewport = document.createElement('div');
    this.viewport.className = 'viewport';
    this.flow = document.createElement('div');
    this.flow.className = 'flow';
    this.flow.lang = book.language;
    this.viewport.appendChild(this.flow);
    this.sheet.appendChild(this.viewport);
    stage.appendChild(this.sheet);
  }

  get chapterNode() {
    return this.flow.firstElementChild as HTMLElement | null;
  }

  private applyStyle() {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    const s = settings;
    this.spread = s.layout === 'spread' ? W > 600 : s.layout === 'single' ? false : W >= 960 && W > H * 1.15;
    const fs = Math.round(s.fontSize * (W < 420 ? 0.94 : 1));
    let m = MARGINS[s.margin - 1] ?? 40;
    if (W < 520) m = Math.round(m * 0.6);
    const maxCol = fs * 36; // ~70 characters per line keeps lines comfortable
    const cols = this.spread ? 2 : 1;
    const gap = this.spread ? Math.max(2 * m, 56) : 2 * m;
    let vw = W - 2 * m;
    let colW = (vw - (cols - 1) * gap) / cols;
    if (colW > maxCol) {
      colW = maxCol;
      vw = cols * colW + (cols - 1) * gap;
    }
    const left = Math.round((W - vw) / 2);
    const top = H < 560 ? 34 : 52;
    const bottom = H < 560 ? 38 : 56;
    const vh = Math.max(120, H - top - bottom);
    Object.assign(this.viewport.style, { left: `${left}px`, top: `${top}px`, width: `${vw}px`, height: `${vh}px` });
    const f = this.flow.style;
    f.width = `${vw}px`;
    f.height = `${vh}px`;
    f.columnWidth = `${colW}px`;
    f.columnGap = `${gap}px`;
    f.setProperty('--fs', `${fs}px`);
    f.setProperty('--lh', String(s.lineHeight));
    f.setProperty('--font', FONTS[s.font].stack);
    f.setProperty('--img-h', `${Math.round(vh * 0.92)}px`);
    this.flow.classList.toggle('justify', s.justify);
    this.flow.classList.toggle('hyphens', s.hyphenate);
    this.flow.classList.toggle('para-space', s.paraSpacing);
    this.flow.classList.toggle('dropcaps', s.dropCaps);
    this.sheet.classList.toggle('spread', this.spread);
    this.step_ = vw + gap;
  }

  async layout() {
    const pos = this.rendered ? this.position() : null;
    this.applyStyle();
    if (pos) {
      this.chapter = -1;
      await this.goTo(pos);
    }
  }

  private async render(i: number) {
    const ch = this.book.chapters[i];
    const node = ch.node.cloneNode(true) as HTMLElement;
    this.flow.replaceChildren(node);
    this.chapter = i;
    this.applyMarks();
    const sentinel = document.createElement('span');
    sentinel.className = 'sentinel';
    node.appendChild(sentinel);
    const imgs = Array.from(node.querySelectorAll('img'));
    await Promise.all(imgs.map((im) => (im.complete ? null : im.decode().catch(() => null))));
    await document.fonts.ready;
    this.paginate();
    this.rendered = true;
  }

  private paginate() {
    this.flow.style.transform = 'translateX(0)';
    const base = this.flow.getBoundingClientRect().left;
    const step = this.step_;
    const pageOfX = (x: number) => Math.max(0, Math.floor((x - base + 2) / step));
    const sentinel = this.flow.querySelector('.sentinel');
    const count = sentinel ? pageOfX(sentinel.getBoundingClientRect().left) + 1 : 1;
    const starts: number[] = new Array(count).fill(-1);
    starts[0] = 0;
    const range = document.createRange();
    const pageOfChar = (node: Text, i: number) => {
      range.setStart(node, i);
      range.setEnd(node, Math.min(node.length, i + 1));
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
      return r.width === 0 && r.left === 0 ? -1 : pageOfX(r.left);
    };
    const w = document.createTreeWalker(this.chapterNode!, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    let off = 0;
    let prevPage = 0;
    while ((n = w.nextNode())) {
      const t = n as Text;
      const len = t.length;
      if (len && t.nodeValue!.trim()) {
        const last = pageOfChar(t, len - 1);
        if (last > prevPage) {
          // Binary search for each page boundary that falls inside this node.
          for (let p = prevPage + 1; p <= last; p++) {
            let lo = 0;
            let hi = len - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              const pm = pageOfChar(t, mid);
              if (pm >= p) hi = mid;
              else lo = mid + 1;
            }
            if (p < count && starts[p] < 0) starts[p] = off + lo;
          }
          prevPage = last;
        }
      }
      off += len;
    }
    // Pages with no text of their own (e.g. full-page images) inherit the previous start.
    for (let p = 1; p < count; p++) if (starts[p] < 0) starts[p] = starts[p - 1];
    this.pageStarts = starts;
  }

  private setPage(p: number) {
    this.page = Math.max(0, Math.min(p, this.pageStarts.length - 1));
    this.flow.style.transform = `translateX(${-this.page * this.step_}px)`;
  }

  pageForOffset(offset: number) {
    let p = 0;
    for (let i = 0; i < this.pageStarts.length; i++) if (this.pageStarts[i] <= offset) p = i;
    return p;
  }

  async goTo(pos: Position) {
    const ch = Math.max(0, Math.min(pos.chapter, this.book.chapters.length - 1));
    if (ch !== this.chapter) await this.render(ch);
    this.setPage(this.pageForOffset(pos.offset));
  }

  canStep(dir: 1 | -1) {
    if (dir === 1) return this.page < this.pageStarts.length - 1 || this.chapter < this.book.chapters.length - 1;
    return this.page > 0 || this.chapter > 0;
  }

  async step(dir: 1 | -1) {
    if (!this.canStep(dir)) return false;
    if (dir === 1) {
      if (this.page < this.pageStarts.length - 1) this.setPage(this.page + 1);
      else {
        await this.render(this.chapter + 1);
        this.setPage(0);
      }
    } else {
      if (this.page > 0) this.setPage(this.page - 1);
      else {
        await this.render(this.chapter - 1);
        this.setPage(this.pageStarts.length - 1);
      }
    }
    return true;
  }

  position(): Position {
    return { chapter: Math.max(0, this.chapter), offset: this.pageStarts[this.page] ?? 0 };
  }

  pageRange(): [number, number] {
    const start = this.pageStarts[this.page] ?? 0;
    const end = this.page + 1 < this.pageStarts.length ? this.pageStarts[this.page + 1] : this.book.chapters[this.chapter].text.length;
    return [start, end];
  }

  progress() {
    const ch = this.book.chapters[this.chapter];
    if (!ch) return 0;
    const atEnd = this.chapter === this.book.chapters.length - 1 && this.page === this.pageStarts.length - 1;
    if (atEnd) return 1;
    return (ch.start + this.pageStarts[this.page]) / Math.max(1, this.book.totalChars);
  }

  positionAt(fraction: number): Position {
    const target = fraction * this.book.totalChars;
    const chs = this.book.chapters;
    let i = chs.length - 1;
    while (i > 0 && chs[i].start > target) i--;
    return { chapter: i, offset: Math.max(0, Math.round(target - chs[i].start)) };
  }

  toc(): TocEntry[] {
    return this.book.flatToc.map((t) => ({ label: t.label, depth: t.depth, pos: { chapter: t.chapter, offset: t.offset } }));
  }

  chapterLabel(pos = this.position()) {
    let label = '';
    for (const t of this.book.flatToc) {
      if (t.chapter < pos.chapter || (t.chapter === pos.chapter && t.offset <= pos.offset + 1)) label = t.label;
      else break;
    }
    return label;
  }

  resolveHref(href: string): Position | null {
    const i = href.indexOf('#');
    const path = i < 0 ? href : href.slice(0, i);
    const frag = i < 0 ? '' : decodeURIComponent(href.slice(i + 1));
    const chapter = path ? this.book.hrefIndex.get(path) : this.chapter;
    if (chapter === undefined) return null;
    let offset = 0;
    if (frag) {
      const node = this.book.chapters[chapter].node;
      const el = node.querySelector('#' + CSS.escape(idPrefix + frag));
      if (el) offset = offsetOfNode(node, el);
    }
    return { chapter, offset };
  }

  /** The element a link points at (for footnote pop-ups), or null. */
  linkTarget(href: string): HTMLElement | null {
    const i = href.indexOf('#');
    if (i < 0) return null;
    const path = href.slice(0, i);
    const chapter = path ? this.book.hrefIndex.get(path) : this.chapter;
    if (chapter === undefined) return null;
    return this.book.chapters[chapter].node.querySelector<HTMLElement>('#' + CSS.escape(idPrefix + decodeURIComponent(href.slice(i + 1))));
  }

  search(q: string): SearchHit[] {
    const hits: SearchHit[] = [];
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return hits;
    this.book.chapters.forEach((ch, ci) => {
      const hay = ch.text.toLowerCase();
      let i = hay.indexOf(needle);
      while (i >= 0 && hits.length < 500) {
        const before = ch.text.slice(Math.max(0, i - 50), i).replace(/\s+/g, ' ');
        const after = ch.text.slice(i + needle.length, i + needle.length + 70).replace(/\s+/g, ' ');
        hits.push({ pos: { chapter: ci, offset: i }, end: i + needle.length, before, match: ch.text.slice(i, i + needle.length), after, label: this.chapterLabel({ chapter: ci, offset: i }) });
        i = hay.indexOf(needle, i + needle.length);
      }
    });
    return hits;
  }

  stats() {
    const ch = this.book.chapters[this.chapter];
    const [s, e] = this.pageRange();
    const g = (ch?.start ?? 0) + s;
    const charsOnPage = Math.max(1, e - s);
    const avg = ch ? ch.text.length / this.pageStarts.length : 1500;
    return {
      location: Math.floor(g / CHARS_PER_LOCATION) + 1,
      totalLocations: Math.ceil(this.book.totalChars / CHARS_PER_LOCATION),
      page: Math.round(g / avg) + 1,
      totalPages: Math.max(1, Math.round(this.book.totalChars / avg)),
      charsLeftChapter: ch ? ch.text.length - s : 0,
      charsLeftBook: this.book.totalChars - g,
      charsOnPage,
    };
  }

  // ------------------------------------------------------------ marks

  applyMarks() {
    const root = this.chapterNode;
    if (!root) return;
    root.querySelectorAll('mark.hl').forEach(unwrap);
    for (const a of this.annotations()) {
      if (a.kind !== 'highlight' || a.chapter !== this.chapter) continue;
      wrapOffsets(root, a.start, a.end, () => {
        const m = document.createElement('mark');
        m.className = `hl hl-${a.color ?? 'yellow'}${a.note ? ' has-note' : ''}`;
        m.dataset.id = a.id;
        return m;
      });
    }
  }

  /** Re-apply marks without moving (used after adding/removing a highlight). */
  refreshMarks() {
    this.applyMarks();
  }

  flash(start: number, end: number) {
    const root = this.chapterNode;
    if (!root) return;
    const marks = wrapOffsets(root, start, end, () => Object.assign(document.createElement('mark'), { className: 'flash' }));
    setTimeout(() => marks.forEach(unwrap), 2400);
  }

  rangeFor(start: number, end: number) {
    return this.chapterNode ? rangeFor(this.chapterNode, start, end) : null;
  }

  /**
   * A static copy of the visible page(s) for the page-turn animation. Long
   * chapters copy only the text on screen, laid out the same way, so the
   * many copies the bending page needs stay cheap to lay out.
   */
  snapshot() {
    const ch = this.book.chapters[this.chapter];
    const root = this.chapterNode;
    if (!ch || !root || ch.text.length < 12000) return this.sheet.cloneNode(true) as HTMLElement;
    const [s, e] = this.pageRange();
    const range = rangeFor(root, s, e);
    if (!range || e - s < 20) return this.sheet.cloneNode(true) as HTMLElement;

    const sheet = this.sheet.cloneNode(false) as HTMLElement;
    const viewport = this.viewport.cloneNode(false) as HTMLElement;
    const flow = this.flow.cloneNode(false) as HTMLElement;
    flow.style.transform = 'none';
    const page = root.cloneNode(false) as HTMLElement;
    page.classList.add('page-snap');
    page.appendChild(range.cloneContents());
    // A paragraph cut at the top of the page continues the previous page: no indent.
    const startNode = range.startContainer;
    const block = (startNode.nodeType === Node.TEXT_NODE ? startNode.parentElement : (startNode as Element))?.closest('p,div,li,blockquote,h1,h2,h3,h4,h5,h6');
    const midBlock = block && root.contains(block) && offsetOfNode(root, block) < s;
    if (midBlock) page.classList.add('cont-start');
    // A paragraph cut at the bottom keeps its last line justified.
    const endNode = range.endContainer;
    const endBlock = (endNode.nodeType === Node.TEXT_NODE ? endNode.parentElement : (endNode as Element))?.closest('p,div,li,blockquote');
    if (endBlock && root.contains(endBlock) && offsetOfNode(root, endBlock) + (endBlock.textContent?.length ?? 0) > e) page.classList.add('cont-end');
    flow.appendChild(page);
    viewport.appendChild(flow);
    sheet.appendChild(viewport);
    return sheet;
  }

  destroy() {
    this.sheet.remove();
  }
}
