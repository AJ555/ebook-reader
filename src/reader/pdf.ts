// Fixed-layout rendering for PDFs with pdf.js. Pages are drawn to canvases
// sized to the screen; dark themes get a gentle colour inversion.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Position } from '../db';
import type { Engine, SearchHit, TocEntry } from './engine';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function openPdf(data: ArrayBuffer) {
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  return Object.assign(doc, { close: () => task.destroy() });
}
type Doc = Awaited<ReturnType<typeof openPdf>>;

export class PdfEngine implements Engine {
  readonly kind = 'fixed' as const;
  spread = false;
  sheet: HTMLElement;
  page = 0; // first page shown (0-based)
  private outline: TocEntry[] = [];
  private texts: string[] | null = null;
  private renderId = 0;
  /** Width / height of the first page; picture books are often wider than tall. */
  aspect = 0.7;

  constructor(private doc: Doc, private stage: HTMLElement, public title: string) {
    this.sheet = document.createElement('div');
    this.sheet.className = 'sheet-page pdf';
    stage.appendChild(this.sheet);
  }

  get count() {
    return this.doc.numPages;
  }

  async init() {
    try {
      const v = (await this.doc.getPage(1)).getViewport({ scale: 1 });
      this.aspect = v.width / v.height;
    } catch {
      /* keep the default */
    }
    try {
      const out = await this.doc.getOutline();
      const walk = async (items: any[] | null, depth: number) => {
        for (const it of items ?? []) {
          let pageIndex = -1;
          try {
            const dest = typeof it.dest === 'string' ? await this.doc.getDestination(it.dest) : it.dest;
            if (dest) pageIndex = await this.doc.getPageIndex(dest[0]);
          } catch {
            /* unresolved destination */
          }
          if (pageIndex >= 0) this.outline.push({ label: it.title, depth, pos: { chapter: pageIndex, offset: 0 } });
          await walk(it.items, depth + 1);
        }
      };
      await walk(out, 0);
    } catch {
      /* no outline */
    }
  }

  async layout() {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    this.spread = W >= 960 && W > H * 1.2 && this.count > 1 && this.aspect < 1;
    if (this.spread && this.page % 2 === 1) this.page -= 1;
    await this.draw();
  }

  private async draw() {
    const id = ++this.renderId;
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    // Wide pages on a wide screen fill it, edge to edge.
    const pad = this.aspect > 1.05 && W > H ? 6 : W < 600 ? 10 : 28;
    const pages = this.spread ? [this.page, this.page + 1].filter((p) => p < this.count) : [this.page];
    const slotW = (W - pad * 2) / (this.spread ? 2 : 1);
    const slotH = H - pad * 2;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const frag = document.createDocumentFragment();
    const tasks: Promise<unknown>[] = [];
    for (const [k, p] of pages.entries()) {
      const page = await this.doc.getPage(p + 1);
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(slotW / v1.width, slotH / v1.height);
      const vp = page.getViewport({ scale: scale * dpr });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      const cssW = vp.width / dpr;
      const cssH = vp.height / dpr;
      c.style.width = `${cssW}px`;
      c.style.height = `${cssH}px`;
      const top = (H - cssH) / 2;
      const left = this.spread ? (k === 0 ? W / 2 - cssW : W / 2) : (W - cssW) / 2;
      c.style.top = `${top}px`;
      c.style.left = `${left}px`;
      c.className = 'pdf-canvas';
      frag.appendChild(c);
      tasks.push(page.render({ canvas: c, canvasContext: c.getContext('2d')!, viewport: vp }).promise.catch(() => null));
    }
    await Promise.all(tasks);
    if (id !== this.renderId) return;
    this.sheet.replaceChildren(frag);
    this.sheet.classList.toggle('spread', this.spread);
  }

  async goTo(pos: Position) {
    let p = Math.max(0, Math.min(pos.chapter, this.count - 1));
    if (this.spread) p -= p % 2;
    this.page = p;
    await this.draw();
  }

  private get stride() {
    return this.spread ? 2 : 1;
  }

  canStep(dir: 1 | -1) {
    return dir === 1 ? this.page + this.stride < this.count : this.page > 0;
  }

  async step(dir: 1 | -1) {
    if (!this.canStep(dir)) return false;
    this.page = Math.max(0, this.page + dir * this.stride);
    await this.draw();
    return true;
  }

  position(): Position {
    return { chapter: this.page, offset: 0 };
  }

  progress() {
    const last = Math.min(this.count - 1, this.page + this.stride - 1);
    return this.count <= 1 ? 1 : last / (this.count - 1);
  }

  positionAt(f: number): Position {
    return { chapter: Math.round(f * (this.count - 1)), offset: 0 };
  }

  toc() {
    return this.outline;
  }

  chapterLabel(pos = this.position()) {
    let label = '';
    for (const t of this.outline) if (t.pos.chapter <= pos.chapter) label = t.label;
    return label;
  }

  async search(q: string): Promise<SearchHit[]> {
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    if (!this.texts) {
      this.texts = [];
      for (let i = 1; i <= this.count; i++) {
        const tc = await (await this.doc.getPage(i)).getTextContent();
        this.texts.push(tc.items.map((it: any) => it.str ?? '').join(' '));
      }
    }
    const hits: SearchHit[] = [];
    this.texts.forEach((t, p) => {
      const hay = t.toLowerCase();
      let i = hay.indexOf(needle);
      while (i >= 0 && hits.length < 300) {
        hits.push({ pos: { chapter: p, offset: 0 }, end: 0, before: t.slice(Math.max(0, i - 50), i), match: t.slice(i, i + needle.length), after: t.slice(i + needle.length, i + needle.length + 70), label: `Page ${p + 1}` });
        i = hay.indexOf(needle, i + needle.length);
      }
    });
    return hits;
  }

  stats() {
    return { location: this.page + 1, totalLocations: this.count, page: this.page + 1, totalPages: this.count, charsLeftChapter: 0, charsLeftBook: (this.count - this.page) * 1800, charsOnPage: 1800 };
  }

  snapshot() {
    const clone = this.sheet.cloneNode(true) as HTMLElement;
    const src = this.sheet.querySelectorAll('canvas');
    clone.querySelectorAll('canvas').forEach((c, i) => c.getContext('2d')!.drawImage(src[i], 0, 0));
    return clone;
  }

  destroy() {
    this.sheet.remove();
    this.doc.close();
  }
}
