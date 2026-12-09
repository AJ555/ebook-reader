// Fixed-layout engine for comic books: one image per page (two side by side on
// wide screens), fitted to the screen. Pages decode ahead of time so turning is instant.
import type { ComicBook } from '../comic';
import type { Position } from '../db';
import type { Engine, SearchHit, TocEntry } from './engine';

export class ComicEngine implements Engine {
  readonly kind = 'fixed' as const;
  spread = false;
  sheet: HTMLElement;
  page = 0;
  private urls = new Map<number, string>();
  private sizes = new Map<number, { w: number; h: number }>();
  private drawId = 0;

  constructor(private book: ComicBook, private stage: HTMLElement, public title: string) {
    this.sheet = document.createElement('div');
    this.sheet.className = 'sheet-page comic';
    stage.appendChild(this.sheet);
  }

  get count() {
    return this.book.pages.length;
  }

  /** An object URL for page i, decoded and with its size known. */
  private async url(i: number) {
    let u = this.urls.get(i);
    if (!u) {
      u = URL.createObjectURL(await this.book.load(i));
      this.urls.set(i, u);
    }
    if (!this.sizes.has(i)) {
      const img = new Image();
      img.src = u;
      await img.decode().catch(() => undefined);
      this.sizes.set(i, { w: img.naturalWidth || 1000, h: img.naturalHeight || 1500 });
    }
    return u;
  }

  /** Keep a few pages either side ready; release the rest. */
  private prefetch() {
    const keep = new Set<number>();
    for (let d = -3; d <= 5; d++) keep.add(this.page + d);
    for (const [i, u] of this.urls) {
      if (!keep.has(i)) {
        URL.revokeObjectURL(u);
        this.urls.delete(i);
      }
    }
    for (const i of keep) if (i >= 0 && i < this.count) void this.url(i);
  }

  async layout() {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    this.spread = W >= 900 && W > H * 1.2 && this.count > 2;
    if (this.spread && this.page > 0 && this.page % 2 === 0) this.page -= 1; // covers stand alone; then pairs 1-2, 3-4…
    await this.draw();
  }

  private pagesShown() {
    if (!this.spread || this.page === 0) return [this.page];
    return [this.page, this.page + 1].filter((p) => p < this.count);
  }

  private async draw() {
    const id = ++this.drawId;
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    const pad = this.spread ? 16 : 4;
    const pages = this.pagesShown();
    const srcs = await Promise.all(pages.map((p) => this.url(p)));
    if (id !== this.drawId) return;
    const frag = document.createDocumentFragment();
    const slotW = (W - pad * 2) / (pages.length === 2 ? 2 : 1);
    const slotH = H - pad * 2;
    pages.forEach((p, k) => {
      const { w, h } = this.sizes.get(p)!;
      const scale = Math.min(slotW / w, slotH / h);
      const cw = w * scale;
      const ch = h * scale;
      const img = document.createElement('img');
      img.src = srcs[k];
      img.alt = `Page ${p + 1}`;
      img.className = 'comic-page';
      img.draggable = false;
      img.style.width = `${cw}px`;
      img.style.height = `${ch}px`;
      img.style.top = `${(H - ch) / 2}px`;
      img.style.left = `${pages.length === 2 ? (k === 0 ? W / 2 - cw : W / 2) : (W - cw) / 2}px`;
      frag.appendChild(img);
    });
    this.sheet.replaceChildren(frag);
    this.sheet.classList.toggle('spread', pages.length === 2);
    this.prefetch();
  }

  async goTo(pos: Position) {
    let p = Math.max(0, Math.min(pos.chapter, this.count - 1));
    if (this.spread && p > 0 && p % 2 === 0) p -= 1;
    this.page = p;
    await this.draw();
  }

  private next(dir: 1 | -1) {
    if (!this.spread) return this.page + dir;
    if (dir === 1) return this.page === 0 ? 1 : this.page + 2;
    return this.page <= 1 ? 0 : this.page - 2;
  }

  canStep(dir: 1 | -1) {
    const n = this.next(dir);
    return dir === 1 ? n < this.count : this.page > 0 && n >= 0;
  }

  async step(dir: 1 | -1) {
    if (!this.canStep(dir)) return false;
    this.page = this.next(dir);
    await this.draw();
    return true;
  }

  position(): Position {
    return { chapter: this.page, offset: 0 };
  }

  progress() {
    const shown = this.pagesShown();
    const last = shown[shown.length - 1];
    return this.count <= 1 ? 1 : last / (this.count - 1);
  }

  positionAt(f: number): Position {
    return { chapter: Math.round(f * (this.count - 1)), offset: 0 };
  }

  toc(): TocEntry[] {
    return [];
  }

  chapterLabel() {
    return '';
  }

  search(): SearchHit[] {
    return [];
  }

  stats() {
    return { location: this.page + 1, totalLocations: this.count, page: this.page + 1, totalPages: this.count, charsLeftChapter: 0, charsLeftBook: (this.count - this.page) * 600, charsOnPage: 600 };
  }

  snapshot() {
    return this.sheet.cloneNode(true) as HTMLElement;
  }

  destroy() {
    this.sheet.remove();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.book.dispose();
  }
}
