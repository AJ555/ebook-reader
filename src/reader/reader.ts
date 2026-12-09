// The reading screen: chrome, gestures, page turns, highlights, notes,
// bookmarks, search, table of contents, X-Ray, read-aloud and stats.
import { bookFile, loadReflow } from '../books';
import { addReadingTime, db, uid, type Annotation, type BookMeta, type Position } from '../db';
import { lookupSheet } from '../lookup';
import { onSettings, persistQuietly, settings, update } from '../settings';
import { settingsPanel } from '../settingsPanel';
import { closeSheets, download, fmtMinutes, h, icon, iconBtn, sheet, toast } from '../ui';
import type { Engine } from './engine';
import { PageTurner, copySnap, rustle } from './flip';
import { ReflowEngine } from './reflow';
import { sentenceAround, textOffset } from './text';
import { xray } from './xray';

/** Lets the router close the open book (e.g. on browser Back). */
export const activeReader: { close: (() => void) | null } = { close: null };

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const COLORS = ['yellow', 'rose', 'sage', 'sky'] as const;

export async function openReader(meta: BookMeta, root: HTMLElement, onExit: () => void) {
  root.replaceChildren();
  const loading = h('div', { class: 'reader-loading' }, h('div', { class: 'loading' }, h('span'), h('span'), h('span')), h('p', null, meta.title));
  root.appendChild(loading);

  const stage = h('div', { class: 'reader-stage' });
  const el = h('div', { class: 'reader' }, stage);

  let engine: Engine;
  let annotations: Annotation[] = await db.byBook(meta.id);
  try {
    const blob = await bookFile(meta);
    root.appendChild(el);
    if (meta.format === 'pdf') {
      const { PdfEngine, openPdf } = await import('./pdf');
      const pdf = new PdfEngine(await openPdf(await blob.arrayBuffer()), stage, meta.title);
      await pdf.init();
      engine = pdf;
    } else {
      const book = await loadReflow(meta, blob);
      engine = new ReflowEngine(book, stage, () => annotations);
    }
    await engine.layout();
    await engine.goTo(meta.position ?? { chapter: 0, offset: 0 });
  } catch (e) {
    el.remove();
    loading.replaceChildren(h('p', null, `Couldn’t open this book: ${(e as Error).message}`), h('button', { class: 'btn', onclick: onExit }, 'Back to library'));
    return;
  }
  loading.remove();

  const reflow = engine instanceof ReflowEngine ? engine : null;
  const turner = new PageTurner(stage, engine);
  meta.lastOpened = Date.now();

  // ---------------------------------------------------------------- chrome
  const runningHead = h('div', { class: 'running-head' });
  const footText = h('button', { class: 'foot-text', title: 'Tap to change', onclick: () => cycleFooter() });
  const footBar = h('div', { class: 'foot-bar' }, h('span'));
  const foot = h('div', { class: 'reader-foot' }, footText, footBar);
  const ribbon = h('div', { class: 'ribbon', 'aria-hidden': 'true' });
  const bookmarkBtn = iconBtn('bookmark', 'Bookmark this page (B)', () => toggleBookmark());
  const ttsBtn = iconBtn('speak', 'Read aloud', () => toggleTts());

  const top = h('header', { class: 'reader-top chrome' },
    iconBtn('back', 'Library', () => exit()),
    h('div', { class: 'top-title' }, h('strong', null, meta.title), h('span', null, meta.author)),
    h('div', { class: 'top-actions' },
      iconBtn('toc', 'Contents (T)', () => openToc()),
      iconBtn('search', 'Search (/)', () => openSearch()),
      iconBtn('note', 'Notes & highlights', () => openNotes()),
      reflow ? iconBtn('xray', 'X-Ray', () => openXray()) : null,
      reflow && 'speechSynthesis' in window ? ttsBtn : null,
      iconBtn('type', 'Display settings', () => sheet('Display', settingsPanel({ fixedLayout: !reflow }), { side: 'right' })),
      bookmarkBtn,
    ),
  );

  const scrub = h('input', { type: 'range', min: 0, max: 1000, step: 1, class: 'scrub', 'aria-label': 'Go to position' }) as HTMLInputElement;
  const scrubLabel = h('div', { class: 'scrub-label' });
  const backChip = h('button', { class: 'back-chip', hidden: true });
  const bottom = h('div', { class: 'reader-bottom chrome' }, backChip, h('div', { class: 'scrub-wrap' }, scrub), scrubLabel);
  el.append(runningHead, foot, ribbon, top, bottom);

  let chromeOpen = false;
  const setChrome = (v: boolean) => {
    chromeOpen = v;
    el.classList.toggle('chrome-open', v);
    if (v) updateScrub();
  };

  // ---------------------------------------------------------------- state & footer
  let pageShownAt = performance.now();
  let saveTimer = 0;
  const FOOTERS = ['location', 'page', 'chapterTime', 'bookTime', 'percent', 'none'] as const;

  function footerText() {
    const s = engine.stats();
    const cpm = settings.charsPerMin;
    const pct = Math.round(engine.progress() * 100);
    if (!reflow) return `Page ${s.page} of ${s.totalPages} · ${pct}%`;
    switch (settings.footer) {
      case 'location': return `Location ${s.location} of ${s.totalLocations} · ${pct}%`;
      case 'page': return `Page ${s.page} of ${s.totalPages}`;
      case 'chapterTime': return `${fmtMinutes(s.charsLeftChapter / cpm)} left in chapter`;
      case 'bookTime': return `${fmtMinutes(s.charsLeftBook / cpm)} left in book`;
      case 'percent': return `${pct}%`;
      default: return '';
    }
  }
  function cycleFooter() {
    const i = FOOTERS.indexOf(settings.footer);
    persistQuietly({ footer: FOOTERS[(i + 1) % FOOTERS.length] });
    refresh();
  }

  function refresh() {
    footText.textContent = footerText() || '·';
    (footBar.firstElementChild as HTMLElement).style.width = `${engine.progress() * 100}%`;
    runningHead.textContent = engine.chapterLabel() || meta.title;
    const bm = currentBookmark();
    ribbon.classList.toggle('on', !!bm);
    bookmarkBtn.classList.toggle('active', !!bm);
    if (chromeOpen) updateScrub();
  }

  function updateScrub() {
    scrub.value = String(Math.round(engine.progress() * 1000));
    const s = engine.stats();
    scrubLabel.textContent = `${engine.chapterLabel() || meta.title} · ${reflow ? `Location ${s.location}` : `Page ${s.page}`}`;
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      meta.position = engine.position();
      meta.progress = engine.progress();
      meta.lastOpened = Date.now();
      if (meta.progress >= 0.995) meta.finished = true;
      await db.put('books', meta);
    }, 400);
  }

  function afterMove(dir: 1 | -1 | 0) {
    const now = performance.now();
    const dt = now - pageShownAt;
    if (dir === 1 && reflow && dt > 4000 && dt < 180000) {
      const sample = engine.stats().charsOnPage / (dt / 60000);
      if (sample > 200 && sample < 4000) persistQuietly({ charsPerMin: Math.round(settings.charsPerMin * 0.88 + sample * 0.12) });
    }
    if (dir !== 0) pagesTurned++;
    pageShownAt = now;
    activity();
    refresh();
    persist();
  }

  // ---------------------------------------------------------------- turning
  let turning = false;
  let queued: 1 | -1 | 0 = 0;
  async function turn(dir: 1 | -1) {
    clearSelection();
    // A press that lands while a turn is being set up is remembered, not dropped.
    if (turning) { queued = dir; return; }
    turning = true;
    try {
      // Turning again mid-animation: let the current page land quickly first.
      if (turner.busy) await turner.hurry();
      if (!engine.canStep(dir)) {
        if (dir === 1) showEndCard();
        else bounce(dir);
        return;
      }
      const anim = reducedMotion() ? 'none' : settings.anim;
      if (anim === 'none') {
        await engine.step(dir);
      } else {
        const oldSnap = engine.snapshot();
        const freeze = copySnap(oldSnap);
        freeze.classList.add('flip-freeze');
        stage.appendChild(freeze);
        await engine.step(dir);
        turner.begin(dir, oldSnap, engine.snapshot(), anim);
        freeze.remove();
        if (settings.sound) rustle();
        void turner.animateTo(1, anim === 'curl' ? (engine.spread ? 820 : 680) : anim === 'flip' ? (engine.spread ? 780 : 620) : anim === 'slide' ? 440 : 320);
      }
      afterMove(dir);
    } finally {
      turning = false;
      if (queued) { const q = queued; queued = 0; void turn(q); }
    }
  }

  function bounce(dir: 1 | -1) {
    stage.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${dir * -14}px)` }, { transform: 'translateX(0)' }], { duration: 260, easing: 'ease-out' });
  }

  async function jump(pos: Position, flashEnd?: number) {
    const before = engine.position();
    closeSheets();
    await engine.goTo(pos);
    if (flashEnd !== undefined && reflow) reflow.flash(pos.offset, flashEnd);
    if (Math.abs(before.chapter - pos.chapter) > 0 || Math.abs(before.offset - pos.offset) > 3000) {
      backChip.hidden = false;
      backChip.textContent = '← Back to where you were';
      backChip.onclick = async () => {
        backChip.hidden = true;
        await engine.goTo(before);
        afterMove(0);
      };
    }
    afterMove(0);
  }

  // ---------------------------------------------------------------- gestures
  let down: { x: number; y: number; t: number; id: number; type: string } | null = null;
  let drag: { dir: 1 | -1; started: boolean; ready: Promise<void> | null; cancelled: boolean } | null = null;
  let suppressClick = false;

  // With a mouse, pages are dragged by their outer edges (elsewhere a drag selects text).
  const EDGE_GRAB = 56;
  const atEdge = (x: number) => {
    const r = stage.getBoundingClientRect();
    return x - r.left < EDGE_GRAB || r.right - x < EDGE_GRAB;
  };
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    let type = e.pointerType;
    if (type === 'mouse' && settings.anim !== 'none' && atEdge(e.clientX) && !(e.target as HTMLElement).closest('a,button,[data-href]')) {
      e.preventDefault(); // no text selection while dragging the page
      type = 'mouse-edge';
    }
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, type };
    drag = null;
    trail = [{ x: e.clientX, t: performance.now() }];
  });

  let trail: { x: number; t: number }[] = [];
  stage.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id || down.type === 'mouse') return;
    const sr = stage.getBoundingClientRect();
    const local = { x: e.clientX - sr.left, y: e.clientY - sr.top };
    const now = performance.now();
    trail.push({ x: e.clientX, t: now });
    while (trail.length > 2 && now - trail[0].t > 90) trail.shift();
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    const curl = settings.anim === 'curl' && !reducedMotion();
    // A curl can be pulled diagonally from a corner, so allow steeper drags.
    if (!drag && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * (curl ? 0.7 : 1.3) && !hasSelection()) {
      const dir: 1 | -1 = dx < 0 ? 1 : -1;
      if (!engine.canStep(dir) || turning) return;
      const anim = reducedMotion() ? 'fade' : settings.anim === 'none' ? 'slide' : settings.anim;
      const grab = { x: down.x - sr.left, y: down.y - sr.top };
      drag = { dir, started: true, ready: null, cancelled: false };
      turning = true;
      if (turner.busy) turner.cancelNow();
      const oldSnap = engine.snapshot();
      const freeze = copySnap(oldSnap);
      freeze.classList.add('flip-freeze');
      stage.appendChild(freeze);
      drag.ready = engine.step(dir).then(() => {
        turner.begin(dir, oldSnap, engine.snapshot(), anim, grab);
        freeze.remove();
      });
      try {
        stage.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (drag && !turner.busy) return;
    if (drag && turner.following) {
      turner.follow(local);
    } else if (drag) {
      const leafW = stage.clientWidth * (engine.spread ? 0.5 : 1);
      const d = Math.sign(dx) === -drag.dir ? Math.abs(dx) : 0;
      // For the book animation the page's free edge follows the finger exactly.
      const sweep = engine.spread ? Math.PI : (112 / 180) * Math.PI;
      const p = settings.anim === 'flip' && !reducedMotion() ? Math.min(1, Math.acos(Math.max(-1, Math.min(1, 1 - (d * 1.15) / leafW))) / sweep) : Math.min(1, d / (leafW * 0.8));
      turner.setProgress(p);
    }
  });

  const endPointer = async (e: PointerEvent) => {
    if (!down || e.pointerId !== down.id) return;
    const d = down;
    down = null;
    if (!drag) return;
    const g = drag;
    drag = null;
    suppressClick = true;
    await g.ready;
    // Velocity over the last ~90 ms decides a flick, signed in the turn direction.
    const a = trail[0];
    const b = trail[trail.length - 1];
    const v = a && b && b.t > a.t ? ((b.x - a.x) / (b.t - a.t)) * -g.dir : 0; // px/ms, + = towards completing
    const commit = v > 0.35 || (turner.progress > 0.3 && v > -0.2);
    if (commit) {
      if (settings.sound) rustle();
      // A fast flick lands faster.
      await turner.animateTo(1, Math.max(260, 560 - v * 160), false, true);
      afterMove(g.dir);
    } else {
      await turner.animateToKeep(0, 360);
      await engine.step(g.dir === 1 ? -1 : 1);
      turner.cleanup();
    }
    turning = false;
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);

  stage.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const target = e.target as HTMLElement;
    const link = target.closest<HTMLElement>('[data-href],[data-external]');
    if (link && reflow) {
      e.preventDefault();
      if (link.dataset.external) {
        if (confirm(`Open ${link.dataset.external} in a new tab?`)) window.open(link.dataset.external, '_blank', 'noopener');
      } else {
        const pos = reflow.resolveHref(link.dataset.href!);
        if (pos) jump(pos);
      }
      return;
    }
    const mark = target.closest<HTMLElement>('mark.hl');
    if (mark && !hasSelection()) {
      const a = annotations.find((x) => x.id === mark.dataset.id);
      if (a) return showHighlightMenu(a, mark.getBoundingClientRect());
    }
    if (hasSelection()) return;
    if (popover.isConnected) return hidePopover();
    const rect = stage.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x < 0.28) turn(-1);
    else if (x > 0.72) turn(1);
    else setChrome(!chromeOpen);
  });

  stage.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 30 && Math.abs(e.deltaX) < 30) return;
    e.preventDefault();
    if (turning || turner.busy) return;
    turn((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
  }, { passive: false });

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.sheet-wrap, .dialog-wrap, .note-editor') || (e.target as HTMLElement).closest('input,textarea,select')) return;
    const k = e.key;
    if (['ArrowRight', 'PageDown', ' ', 'j'].includes(k)) (e.preventDefault(), turn(1));
    else if (['ArrowLeft', 'PageUp', 'k'].includes(k)) (e.preventDefault(), turn(-1));
    else if (k === 'Escape') chromeOpen ? setChrome(false) : exit();
    else if (k === 't') openToc();
    else if (k === '/') (e.preventDefault(), openSearch());
    else if (k === 'b') toggleBookmark();
    else if (k === 'n') openNotes();
    else if (k === 'f') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    else if (k === '+' || k === '=') update({ fontSize: Math.min(36, settings.fontSize + 1) });
    else if (k === '-') update({ fontSize: Math.max(14, settings.fontSize - 1) });
  };
  document.addEventListener('keydown', onKey);

  scrub.addEventListener('input', () => {
    const pos = engine.positionAt(+scrub.value / 1000);
    scrubLabel.textContent = `${engine.chapterLabel(pos) || meta.title} · ${Math.round(+scrub.value / 10)}%`;
  });
  scrub.addEventListener('change', () => jump(engine.positionAt(+scrub.value / 1000)));

  // ---------------------------------------------------------------- selection & highlights
  const popover = h('div', { class: 'popover', role: 'toolbar' });
  const hasSelection = () => {
    const s = getSelection();
    return !!s && !s.isCollapsed && !!reflow?.chapterNode?.contains(s.anchorNode);
  };
  const clearSelection = () => {
    getSelection()?.removeAllRanges();
    hidePopover();
  };
  function hidePopover() {
    popover.remove();
  }
  function placePopover(rect: DOMRect) {
    el.appendChild(popover);
    const pw = popover.offsetWidth;
    const ph = popover.offsetHeight;
    let x = rect.left + rect.width / 2 - pw / 2;
    x = Math.max(8, Math.min(window.innerWidth - pw - 8, x));
    let y = rect.top - ph - 12;
    if (y < 8) y = rect.bottom + 12;
    popover.style.left = `${x}px`;
    popover.style.top = `${y}px`;
  }

  function selectionInfo() {
    const s = getSelection();
    const root = reflow?.chapterNode;
    if (!s || s.isCollapsed || !root || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!root.contains(r.commonAncestorContainer)) return null;
    let start = textOffset(root, r.startContainer, r.startOffset);
    let end = textOffset(root, r.endContainer, r.endOffset);
    const text = reflow!.book.chapters[reflow!.chapter].text;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end <= start) return null;
    return { start, end, text: text.slice(start, end), rect: r.getBoundingClientRect() };
  }

  let selTimer = 0;
  const onSelChange = () => {
    clearTimeout(selTimer);
    selTimer = window.setTimeout(() => {
      const info = selectionInfo();
      if (info) showSelectionMenu(info);
      else if (popover.dataset.kind === 'sel') hidePopover();
    }, 260);
  };
  document.addEventListener('selectionchange', onSelChange);

  function context(start: number, end: number) {
    return sentenceAround(reflow!.book.chapters[reflow!.chapter].text, start, end);
  }

  function showSelectionMenu(info: { start: number; end: number; text: string; rect: DOMRect }) {
    popover.dataset.kind = 'sel';
    const oneWord = /^[\p{L}'’-]+$/u.test(info.text);
    popover.replaceChildren(
      h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { class: `swatch sw-${c}`, 'aria-label': `Highlight ${c}`, onclick: () => addHighlight(info, c) }))),
      h('span', { class: 'sep' }),
      h('button', { class: 'pop-btn', onclick: () => addHighlight(info, 'yellow', true) }, icon('note', 17), 'Note'),
      h('button', { class: 'pop-btn', onclick: () => (clearSelection(), lookupSheet(info.text, { context: context(info.start, info.end), bookId: meta.id, bookTitle: meta.title })) }, icon(oneWord ? 'book' : 'globe', 17), oneWord ? 'Define' : 'Look up'),
      h('button', { class: 'pop-btn', onclick: () => (navigator.clipboard?.writeText(info.text), clearSelection(), toast('Copied')) }, icon('copy', 17), 'Copy'),
      h('button', { class: 'pop-btn', onclick: () => (clearSelection(), openSearch(info.text)) }, icon('search', 17), 'Search'),
    );
    placePopover(info.rect);
  }

  async function addHighlight(info: { start: number; end: number; text: string }, color: Annotation['color'], withNote = false) {
    const a: Annotation = { id: uid(), bookId: meta.id, kind: 'highlight', chapter: reflow!.chapter, start: info.start, end: info.end, text: info.text, color, createdAt: Date.now() };
    annotations.push(a);
    await db.put('annotations', a);
    clearSelection();
    reflow!.refreshMarks();
    if (withNote) editNote(a);
  }

  function showHighlightMenu(a: Annotation, rect: DOMRect) {
    popover.dataset.kind = 'hl';
    popover.replaceChildren(
      h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { class: `swatch sw-${c} ${a.color === c ? 'on' : ''}`, 'aria-label': c, onclick: async () => ((a.color = c), await db.put('annotations', a), reflow!.refreshMarks(), hidePopover()) }))),
      h('span', { class: 'sep' }),
      h('button', { class: 'pop-btn', onclick: () => (hidePopover(), editNote(a)) }, icon('note', 17), a.note ? 'Edit note' : 'Note'),
      h('button', { class: 'pop-btn', onclick: () => (navigator.clipboard?.writeText(a.text), hidePopover(), toast('Copied')) }, icon('copy', 17), 'Copy'),
      h('button', { class: 'pop-btn', onclick: () => removeAnnotation(a) }, icon('trash', 17), 'Remove'),
    );
    if (a.note) popover.prepend(h('div', { class: 'pop-note' }, a.note));
    placePopover(rect);
  }

  async function removeAnnotation(a: Annotation) {
    annotations = annotations.filter((x) => x.id !== a.id);
    await db.del('annotations', a.id);
    hidePopover();
    reflow?.refreshMarks();
    refresh();
  }

  function editNote(a: Annotation) {
    const ta = h('textarea', { placeholder: 'Write a note…', rows: 5 }, a.note ?? '') as HTMLTextAreaElement;
    const close = () => wrap.remove();
    const save = async () => {
      a.note = ta.value.trim() || undefined;
      await db.put('annotations', a);
      reflow?.refreshMarks();
      close();
    };
    const wrap = h('div', { class: 'dialog-wrap note-editor', onclick: (e: Event) => e.target === wrap && close() },
      h('div', { class: 'dialog' },
        h('blockquote', { class: 'note-quote' }, a.text.length > 220 ? a.text.slice(0, 220) + '…' : a.text),
        ta,
        h('div', { class: 'dialog-actions' }, h('button', { class: 'btn ghost', onclick: close }, 'Cancel'), h('button', { class: 'btn', onclick: save }, 'Save')),
      ),
    );
    document.body.appendChild(wrap);
    ta.focus();
  }

  // ---------------------------------------------------------------- bookmarks
  function currentBookmark() {
    const pos = engine.position();
    if (!reflow) return annotations.find((a) => a.kind === 'bookmark' && a.chapter >= pos.chapter && a.chapter < pos.chapter + (engine.spread ? 2 : 1));
    const [s, e] = reflow.pageRange();
    return annotations.find((a) => a.kind === 'bookmark' && a.chapter === pos.chapter && a.start >= s && a.start < Math.max(e, s + 1));
  }

  async function toggleBookmark() {
    const bm = currentBookmark();
    if (bm) {
      await removeAnnotation(bm);
      toast('Bookmark removed');
    } else {
      const pos = engine.position();
      const text = reflow ? reflow.book.chapters[pos.chapter].text.slice(pos.offset, pos.offset + 140).replace(/\s+/g, ' ').trim() : `Page ${pos.chapter + 1}`;
      const a: Annotation = { id: uid(), bookId: meta.id, kind: 'bookmark', chapter: pos.chapter, start: pos.offset, end: pos.offset, text, createdAt: Date.now() };
      annotations.push(a);
      await db.put('annotations', a);
      toast('Page bookmarked');
    }
    refresh();
  }

  // ---------------------------------------------------------------- panels
  function openToc() {
    const items = engine.toc();
    const cur = engine.position();
    let currentIdx = -1;
    items.forEach((t, i) => {
      if (t.pos.chapter < cur.chapter || (t.pos.chapter === cur.chapter && t.pos.offset <= cur.offset + 1)) currentIdx = i;
    });
    const list = h('ol', { class: 'toc' },
      ...items.map((t, i) => h('li', { class: `${i === currentIdx ? 'current' : ''}`, style: { paddingLeft: `${t.depth * 16}px` } },
        h('button', { onclick: () => jump(t.pos) }, t.label))),
    );
    const head = h('div', { class: 'toc-head' },
      h('div', { class: 'toc-title' }, meta.title), h('div', { class: 'muted' }, meta.author),
      h('div', { class: 'toc-progress' }, h('div', { class: 'foot-bar' }, h('span', { style: { width: `${engine.progress() * 100}%` } })), h('span', null, `${Math.round(engine.progress() * 100)}% read`)),
    );
    sheet('Contents', h('div', null, head, items.length ? list : h('p', { class: 'muted' }, 'This book has no table of contents.')), { side: 'left' });
    requestAnimationFrame(() => list.querySelector('.current')?.scrollIntoView({ block: 'center' }));
  }

  function openSearch(initial = '') {
    const input = h('input', { type: 'search', class: 'input', placeholder: 'Search this book', value: initial }) as HTMLInputElement;
    const results = h('div', { class: 'search-results' });
    let timer = 0;
    const run = async () => {
      const q = input.value;
      if (q.trim().length < 2) return results.replaceChildren();
      results.replaceChildren(h('div', { class: 'loading' }, h('span'), h('span'), h('span')));
      const hits = await engine.search(q);
      results.replaceChildren(
        h('div', { class: 'muted small' }, hits.length ? `${hits.length >= 500 ? '500+' : hits.length} results` : 'No results'),
        ...hits.slice(0, 300).map((r) => h('button', { class: 'hit', onclick: () => jump(r.pos, reflow ? r.end : undefined) },
          h('span', { class: 'hit-label' }, r.label),
          h('span', { class: 'hit-text' }, '…' + r.before, h('mark', null, r.match), r.after + '…'))),
      );
    };
    input.addEventListener('input', () => (clearTimeout(timer), (timer = window.setTimeout(run, 250))));
    sheet('Search', h('div', null, input, results), { side: 'right' });
    setTimeout(() => input.focus(), 50);
    if (initial) run();
  }

  function openNotes() {
    let filter: 'all' | 'highlight' | 'note' | 'bookmark' = 'all';
    const list = h('div', { class: 'notes-list' });
    const chips = h('div', { class: 'chips' });
    const render = () => {
      chips.replaceChildren(...([['all', 'All'], ['highlight', 'Highlights'], ['note', 'Notes'], ['bookmark', 'Bookmarks']] as const).map(([v, l]) =>
        h('button', { class: `chip ${filter === v ? 'on' : ''}`, onclick: () => ((filter = v), render()) }, l)));
      const items = annotations
        .filter((a) => filter === 'all' || (filter === 'note' ? !!a.note : a.kind === filter))
        .sort((a, b) => a.chapter - b.chapter || a.start - b.start);
      list.replaceChildren(
        ...(items.length ? items.map((a) => h('div', { class: `note-item kind-${a.kind}` },
          h('button', { class: 'note-jump', onclick: () => jump({ chapter: a.chapter, offset: a.start }) },
            h('span', { class: 'note-meta' }, a.kind === 'bookmark' ? 'Bookmark' : 'Highlight', ' · ', engine.chapterLabel({ chapter: a.chapter, offset: a.start }) || (reflow ? '' : `Page ${a.chapter + 1}`)),
            h('span', { class: `note-text ${a.color ? 'c-' + a.color : ''}` }, a.text),
            a.note ? h('span', { class: 'note-note' }, a.note) : null),
          h('div', { class: 'note-actions' },
            a.kind === 'highlight' ? iconBtn('note', 'Edit note', () => editNote(a)) : null,
            iconBtn('trash', 'Delete', async () => (await removeAnnotation(a), render()))),
        )) : [h('p', { class: 'muted' }, 'Select text to highlight it, or press the bookmark icon to mark a page.')]),
      );
    };
    render();
    const exportBtn = h('button', { class: 'btn ghost small', onclick: () => exportNotes() }, icon('download', 16), 'Export');
    sheet('Notebook', h('div', null, h('div', { class: 'row-between' }, chips, exportBtn), list), { side: 'right' });
  }

  function exportNotes() {
    const items = annotations.slice().sort((a, b) => a.chapter - b.chapter || a.start - b.start);
    let md = `# ${meta.title}\n*${meta.author}*\n\n`;
    for (const a of items) {
      const where = engine.chapterLabel({ chapter: a.chapter, offset: a.start });
      if (a.kind === 'bookmark') md += `- 🔖 Bookmark${where ? ` — ${where}` : ''}: ${a.text}\n\n`;
      else md += `> ${a.text.replace(/\n/g, '\n> ')}\n\n${a.note ? `**Note:** ${a.note}\n\n` : ''}${where ? `<sub>${where}</sub>\n\n` : ''}---\n\n`;
    }
    download(`${meta.title.replace(/[^\w ]+/g, '').trim() || 'notes'} — notes.md`, md);
  }

  function openXray() {
    if (!reflow) return;
    const terms = xray(reflow.book);
    const max = Math.max(1, ...terms.flatMap((t) => t.bins));
    const list = h('div', { class: 'xray' },
      h('p', { class: 'muted small' }, 'People, places and ideas that recur in this book. The strip shows where each appears from beginning to end.'),
      ...terms.map((t) => h('button', { class: 'xray-item', onclick: () => openSearch(t.name) },
        h('div', { class: 'xray-top' }, h('strong', null, t.name), h('span', { class: 'muted small' }, `${t.count} mentions`)),
        h('div', { class: 'xray-bins' }, ...t.bins.map((b) => h('span', { style: { opacity: String(b ? 0.25 + 0.75 * (b / max) : 0.08) } }))),
      )),
    );
    sheet('X-Ray', list, { side: 'right' });
  }

  // ---------------------------------------------------------------- read aloud
  let speaking = false;
  let utterGen = 0;
  function toggleTts() {
    if (speaking) return stopTts();
    speaking = true;
    ttsBtn.classList.add('active');
    ttsBtn.replaceChildren(icon('pause'));
    speakFrom(engine.position());
  }
  function stopTts() {
    speaking = false;
    utterGen++;
    speechSynthesis.cancel();
    ttsBtn.classList.remove('active');
    ttsBtn.replaceChildren(icon('speak'));
  }
  function speakFrom(pos: Position) {
    if (!reflow || !speaking) return;
    const gen = ++utterGen;
    const text = reflow.book.chapters[pos.chapter].text;
    // Speak sentence by sentence so the page can follow along.
    const re = /[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g;
    re.lastIndex = pos.offset;
    const next = async () => {
      if (gen !== utterGen || !speaking) return;
      const start = re.lastIndex;
      const m = re.exec(text);
      if (!m || !m[0].trim()) {
        if (reflow.chapter < reflow.book.chapters.length - 1) {
          await engine.goTo({ chapter: reflow.chapter + 1, offset: 0 });
          afterMove(1);
          return speakFrom(engine.position());
        }
        return stopTts();
      }
      // Follow along: turn the page when the sentence starts beyond it.
      while (reflow.chapter === pos.chapter && start >= reflow.pageRange()[1] && engine.canStep(1)) {
        await engine.step(1);
        afterMove(1);
      }
      const u = new SpeechSynthesisUtterance(m[0].trim());
      u.lang = reflow.book.language || 'en';
      u.rate = 1;
      u.onend = () => next();
      u.onerror = () => stopTts();
      speechSynthesis.speak(u);
    };
    speechSynthesis.cancel();
    next();
  }

  // ---------------------------------------------------------------- end of book
  function showEndCard() {
    if (el.querySelector('.end-card')) return;
    meta.finished = true;
    meta.progress = 1;
    db.put('books', meta);
    const card = h('div', { class: 'end-card' },
      h('div', { class: 'end-mark' }, icon('sparkle', 28)),
      h('h2', null, 'The end.'),
      h('p', null, `You finished `, h('em', null, meta.title), '.'),
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'btn ghost', onclick: () => card.remove() }, 'Stay here'),
        h('button', { class: 'btn', onclick: () => exit() }, 'Back to library')),
    );
    el.appendChild(card);
  }

  // ---------------------------------------------------------------- reading time
  let lastActivity = Date.now();
  let pagesTurned = 0;
  let sinceBreak = 0;
  const activity = () => (lastActivity = Date.now());
  el.addEventListener('pointermove', activity, { passive: true });
  const TICK = 15000;
  const ticker = window.setInterval(async () => {
    if (document.hidden || (Date.now() - lastActivity > 120000 && !speaking)) return;
    await addReadingTime(TICK, pagesTurned);
    pagesTurned = 0;
    meta.readingMs = (meta.readingMs ?? 0) + TICK;
    sinceBreak += TICK;
    if (settings.breakReminder && sinceBreak >= 20 * 60 * 1000) {
      sinceBreak = 0;
      toast('Time to rest your eyes — look at something 20 feet away for 20 seconds.', 8000);
    }
  }, TICK);

  // ---------------------------------------------------------------- settings & resize
  let layoutTimer = 0;
  const relayout = () => {
    clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(async () => {
      turner.cancelNow();
      await engine.layout();
      refresh();
    }, 120);
  };
  const LAYOUT_KEYS = ['font', 'fontSize', 'lineHeight', 'margin', 'justify', 'hyphenate', 'paraSpacing', 'layout'] as const;
  let lastLayoutSig = LAYOUT_KEYS.map((k) => settings[k]).join('|');
  const offSettings = onSettings(() => {
    const sig = LAYOUT_KEYS.map((k) => settings[k]).join('|');
    if (sig !== lastLayoutSig) {
      lastLayoutSig = sig;
      relayout();
    }
    refresh();
  });
  const ro = new ResizeObserver(relayout);
  ro.observe(stage);

  let exited = false;
  function exit() {
    if (exited) return;
    exited = true;
    activeReader.close = null;
    stopTts();
    clearInterval(ticker);
    clearTimeout(saveTimer);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('selectionchange', onSelChange);
    offSettings();
    ro.disconnect();
    closeSheets();
    meta.position = engine.position();
    meta.progress = Math.max(meta.finished ? 1 : 0, engine.progress());
    db.put('books', meta).then(() => {
      engine.destroy();
      if (reflow) reflow.book.dispose();
      onExit();
    });
  }

  activeReader.close = exit;
  refresh();
  setChrome(!meta.position);
  if (!meta.position) setTimeout(() => setChrome(false), 2200);
}
