// The reading screen: chrome, gestures, page turns, highlights, notes,
// bookmarks, search, table of contents, X-Ray, read-aloud and stats.
import { bookFile, loadReflow } from '../books';
import { addReadingTime, db, uid, type Annotation, type BookMeta, type Position } from '../db';
import { lookupSheet, quickDefine } from '../lookup';
import { haptic, keepAwake, lockRotation, native, shareText, volumeKeysTurnPages } from '../native';
import { FONTS, THEMES, onSettings, persistQuietly, settings, update } from '../settings';
import { settingsPanel } from '../settingsPanel';
import { cover } from '../covers';
import { closeSheets, download, fmtMinutes, h, icon, iconBtn, sheet, toast } from '../ui';
import type { Engine } from './engine';
import { PageTurner, copySnap, painted, rustle } from './flip';
import { ReflowEngine } from './reflow';
import { sentenceAround, textOffset } from './text';
import { speaker } from './tts';
import { xray } from './xray';
import { Zoomer } from './zoom';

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
    } else if (meta.format === 'cbz' || meta.format === 'cbr') {
      const [{ openComic }, { ComicEngine }] = await Promise.all([import('../comic'), import('./comicEngine')]);
      engine = new ComicEngine(await openComic(blob, meta.format), stage, meta.title);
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
  // Comics and PDFs zoom: pinch, or double-tap.
  const zoomer = reflow ? null : new Zoomer(stage, () => (engine as unknown as { sheet: HTMLElement }).sheet);
  const zoomBusy = () => !!zoomer && (zoomer.zoomed || performance.now() < zoomer.quietUntil);
  meta.lastOpened = Date.now();
  meta.startedAt ??= Date.now();
  if (settings.keepAwake) keepAwake(true);
  volumeKeysTurnPages(settings.volumeKeys, (d) => turn(d));

  // ---------------------------------------------------------------- chrome
  const runningHead = h('div', { class: 'running-head' });
  const footText = h('button', { class: 'foot-text', title: 'Tap to change', onclick: () => cycleFooter() });
  const footBar = h('div', { class: 'foot-bar' }, h('span'));
  const foot = h('div', { class: 'reader-foot' }, footText, footBar);
  const ribbon = h('div', { class: 'ribbon', 'aria-hidden': 'true' });
  const bookmarkBtn = iconBtn('bookmark', 'Bookmark this page (B)', () => toggleBookmark());
  bookmarkBtn.classList.add('round-btn');
  const canListen = !!reflow && speaker.available();
  let listening = false; // the listening player is showing
  let speaking = false; // audio is running

  const topChapter = h('span', { class: 'top-chap' });
  const backBtn = iconBtn('back', 'Library', () => exit());
  backBtn.classList.add('round-btn');
  // Fixed pages (PDFs, comics) can lock the screen sideways, per book.
  const rotateBtn = reflow ? null : iconBtn('rotate', 'Rotate for full screen', () => toggleLandscape());
  rotateBtn?.classList.add('round-btn');
  const top = h('header', { class: 'reader-top chrome' },
    backBtn,
    h('button', { class: 'top-title', title: 'About this book', onclick: () => openDetails() }, topChapter, h('strong', null, meta.title)),
    h('div', { class: 'top-right' }, rotateBtn, bookmarkBtn),
  );
  const pageAspect = () => (engine as unknown as { aspect?: number }).aspect ?? 0.7;
  function applyOrientation() {
    rotateBtn?.classList.toggle('active', meta.orientation === 'landscape');
    el.classList.toggle('landscape-lock', meta.orientation === 'landscape');
    if (meta.orientation) {
      void lockRotation(meta.orientation);
      // Browsers only lock the screen in full screen.
      if (!native && meta.orientation === 'landscape' && !document.fullscreenElement) document.documentElement.requestFullscreen?.().then(() => lockRotation('landscape')).catch(() => undefined);
    } else void lockRotation(settings.rotation);
  }
  function toggleLandscape() {
    meta.orientation = meta.orientation === 'landscape' ? undefined : 'landscape';
    if (!meta.orientation && !native && document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    db.put('books', meta);
    applyOrientation();
    hint?.remove();
  }
  // Wide picture-book pages on an upright phone: offer to turn the screen.
  let hint: HTMLElement | null = null;
  function maybeHintRotate() {
    if (reflow || meta.orientation || meta.rotateHinted || pageAspect() < 1.15 || el.clientWidth > el.clientHeight) return;
    meta.rotateHinted = true;
    db.put('books', meta);
    hint = h('div', { class: 'rotate-hint', role: 'status' },
      icon('rotate', 18), h('span', null, 'Wide pages — turn sideways to fill the screen'),
      h('button', { class: 'btn small accent', onclick: () => toggleLandscape() }, 'Rotate'),
      iconBtn('close', 'Dismiss', () => hint?.remove()));
    el.appendChild(hint);
    setTimeout(() => hint?.remove(), 12000);
  }
  // Tools sit in a slim rail on the page's edge.
  const rail = h('nav', { class: 'tool-rail chrome', 'aria-label': 'Reader tools' },
    iconBtn('toc', 'Contents (T)', () => openToc()),
    iconBtn('search', 'Search (/)', () => openSearch()),
    iconBtn('note', 'Notes & highlights (N)', () => openNotes()),
    reflow ? iconBtn('xray', 'X-Ray', () => openXray()) : null,
  );

  const scrub = h('input', { type: 'range', min: 0, max: 1000, step: 1, class: 'scrub', 'aria-label': 'Go to position' }) as HTMLInputElement;
  const scrubLabel = h('div', { class: 'scrub-label' });
  const backChip = h('button', { class: 'back-chip', hidden: true });
  let timeMode = 0;
  const timeChip = h('button', { class: 'dock-chip', title: 'Time left — tap to switch', onclick: () => ((timeMode = 1 - timeMode), updateDock()) }, icon('timer', 17), h('span'));
  const readSeg = h('button', { class: 'on', onclick: () => stopListening() }, 'Read');
  const listenSeg = h('button', { onclick: () => (startListening(), setChrome(false)) }, 'Listen');
  const pageText = h('span', { class: 'page-pill-text' });
  const modeEl = canListen
    ? h('div', { class: 'mode-seg', role: 'group', 'aria-label': 'Mode' }, readSeg, listenSeg)
    : h('div', { class: 'page-pill' }, iconBtn('back', 'Previous page', () => turn(-1)), pageText, iconBtn('chev', 'Next page', () => turn(1)));
  const lightBtn = h('button', { class: 'dock-round', 'aria-label': 'Light & theme', onclick: () => toggleLight() }, icon('sun', 19));
  const typeBtn = h('button', { class: 'dock-round', 'aria-label': 'Display settings', onclick: () => sheet('Display', settingsPanel({ fixedLayout: !reflow }), { side: 'right' }) }, icon('type', 19));
  const bottom = h('div', { class: 'reader-bottom chrome' },
    backChip,
    h('div', { class: 'scrub-row' },
      iconBtn('back', 'Previous chapter', () => chapterJump(-1)),
      h('div', { class: 'scrub-wrap' }, scrub),
      iconBtn('chev', 'Next chapter', () => chapterJump(1))),
    scrubLabel,
    h('div', { class: 'dock' }, timeChip, modeEl, lightBtn, typeBtn));
  el.append(runningHead, foot, ribbon, top, rail, bottom);

  // The page steps back into a card while the controls are out.
  function fitStage() {
    const H = el.clientHeight;
    const topH = top.offsetHeight + 6;
    const botH = bottom.offsetHeight + 10;
    const shrink = Math.max(0.6, Math.min(0.9, (H - topH - botH) / H, (el.clientWidth - 96) / el.clientWidth));
    el.style.setProperty('--shrink', shrink.toFixed(3));
    el.style.setProperty('--dock-h', `${botH}px`);
    el.style.setProperty('--lift', `${Math.round((topH + (H - botH)) / 2 - H / 2)}px`);
  }

  let chromeOpen = false;
  const setChrome = (v: boolean) => {
    chromeOpen = v;
    if (v) (updateScrub(), updateDock(), fitStage());
    else hideLight();
    el.classList.toggle('chrome-open', v);
  };
  el.addEventListener('click', (e) => {
    // A tap on the backdrop around the shrunken page puts the page back.
    if (chromeOpen && e.target === el) setChrome(false);
  });

  // Previous / next chapter, by the table of contents when there is one.
  const cmp = (a: Position, b: Position) => a.chapter - b.chapter || a.offset - b.offset;
  async function chapterJump(dir: 1 | -1) {
    const toc = engine.toc().map((t) => t.pos).sort(cmp);
    const here = engine.position();
    let target: Position | undefined;
    if (toc.length > 1) {
      let i = -1;
      toc.forEach((p, k) => cmp(p, here) <= 0 && (i = k));
      if (dir === 1) target = toc[i + 1];
      else target = i >= 0 && (here.chapter !== toc[i].chapter || here.offset - toc[i].offset > 300) ? toc[i] : toc[Math.max(0, i - 1)];
    } else if (reflow) {
      const c = here.chapter + (dir === 1 ? 1 : here.offset > 300 ? 0 : -1);
      if (c >= 0 && c < reflow.book.chapters.length) target = { chapter: c, offset: 0 };
    }
    if (!target) return bounce(dir);
    await engine.goTo(target);
    afterMove(0);
  }

  function updateDock() {
    const s = engine.stats();
    const label = timeChip.lastChild as HTMLElement;
    if (reflow) {
      const mins = (timeMode ? s.charsLeftBook : s.charsLeftChapter) / settings.charsPerMin;
      const short = (m: number) => (m < 1 ? '<1 min' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`);
      label.textContent = timeMode ? `${short(mins)} · book` : short(mins);
      timeChip.title = timeMode ? 'Time left in the book — tap for the chapter' : 'Time left in this chapter — tap for the book';
    } else {
      const left = s.totalPages - s.page;
      label.textContent = timeMode ? `${left} pages left` : `${fmtMinutes(meta.minutesLeft ?? left * 1.5)} left`;
      pageText.textContent = `${s.page} / ${s.totalPages}`;
    }
    readSeg.classList.toggle('on', !listening);
    listenSeg.classList.toggle('on', listening);
  }

  // Quick light: theme, warmth and dimming without opening the full panel.
  let lightPop: HTMLElement | null = null;
  function hideLight() {
    lightPop?.remove();
    lightPop = null;
    lightBtn.classList.remove('on');
  }
  function toggleLight() {
    if (lightPop) return hideLight();
    const themes = h('div', { class: 'light-themes' });
    const renderThemes = () => themes.replaceChildren(...(Object.keys(THEMES) as (keyof typeof THEMES)[]).map((id) =>
      h('button', { class: `light-theme ${settings.theme === id ? 'on' : ''}`, style: { background: THEMES[id].bg, color: THEMES[id].fg }, 'aria-label': THEMES[id].name, onclick: () => (update({ theme: id, autoNight: false }), renderThemes()) },
        h('span', null, 'Aa'))));
    renderThemes();
    const range = (label: string, key: 'warmth' | 'dim', max: number) => {
      const r = h('input', { type: 'range', min: 0, max, value: settings[key], class: 'scrub' }) as HTMLInputElement;
      r.addEventListener('input', () => update({ [key]: +r.value }));
      return h('label', { class: 'light-row' }, h('span', null, label), r);
    };
    lightPop = h('div', { class: 'light-pop', role: 'dialog', 'aria-label': 'Light' }, themes, range('Warmth', 'warmth', 100), range('Dim', 'dim', 60));
    el.appendChild(lightPop);
    lightBtn.classList.add('on');
  }

  function openDetails() {
    const s = engine.stats();
    const hls = annotations.filter((a) => a.kind === 'highlight').length;
    const stat = (v: string, l: string) => h('div', { class: 'detail-stat' }, h('strong', null, v), h('span', null, l));
    const lang = reflow?.book.language;
    sheet('About this book', h('div', { class: 'book-detail' },
      cover(meta, 'lg'),
      h('h3', null, meta.title),
      h('p', { class: 'muted' }, meta.author),
      h('div', { class: 'detail-stats' },
        stat(`${Math.round(engine.progress() * 100)}%`, 'Read'),
        stat(String(s.totalPages), 'Pages'),
        lang ? stat(lang.split('-')[0].toUpperCase(), 'Language') : stat(meta.format.toUpperCase(), 'Format'),
        stat(meta.minutesLeft != null ? (meta.minutesLeft < 60 ? `${meta.minutesLeft}m` : `${Math.floor(meta.minutesLeft / 60)}h ${meta.minutesLeft % 60}m`) : '—', 'Left'),
        stat(String(hls), 'Highlights')),
      meta.readingMs ? h('p', { class: 'muted small' }, `You’ve spent ${fmtMinutes(meta.readingMs / 60000)} with this book.`) : null,
    ), { side: 'bottom' });
  }

  // ---------------------------------------------------------------- state & footer
  let pageShownAt = performance.now();
  let saveTimer = 0;
  const FOOTERS = ['smart', 'location', 'page', 'chapterTime', 'bookTime', 'percent', 'none'] as const;

  function footerText() {
    const s = engine.stats();
    const cpm = settings.charsPerMin;
    const pct = Math.round(engine.progress() * 100);
    if (!reflow) return `Page ${s.page} of ${s.totalPages} · ${pct}%`;
    switch (settings.footer) {
      case 'smart': {
        const left = s.charsLeftChapter / cpm;
        return `${left < 1 ? 'Chapter ends soon' : `${fmtMinutes(left)} left in chapter`} · ${pct}%`;
      }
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
    topChapter.textContent = engine.chapterLabel() || meta.author;
    const bm = currentBookmark();
    ribbon.classList.toggle('on', !!bm);
    bookmarkBtn.classList.toggle('active', !!bm);
    if (chromeOpen) (updateScrub(), updateDock());
  }

  function updateScrub() {
    scrub.value = String(Math.round(engine.progress() * 1000));
    const s = engine.stats();
    scrubLabel.textContent = `${engine.chapterLabel() || meta.title} · ${s.page} of ${s.totalPages}`;
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      meta.position = engine.position();
      meta.progress = engine.progress();
      meta.lastOpened = Date.now();
      meta.chapterLabel = engine.chapterLabel() || undefined;
      if (reflow) meta.minutesLeft = Math.round(engine.stats().charsLeftBook / settings.charsPerMin);
      else {
        const st = engine.stats();
        meta.minutesLeft = Math.round((st.totalPages - st.page) * (meta.format === 'cbz' || meta.format === 'cbr' ? 0.4 : 1.5));
      }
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
      zoomer?.reset();
      if (!engine.canStep(dir)) {
        if (dir === 1) showEndCard();
        else bounce(dir);
        return;
      }
      const anim = reducedMotion() ? 'none' : settings.anim;
      if (anim === 'none') {
        await engine.step(dir);
        if (settings.haptics) haptic('light');
      } else {
        const oldSnap = engine.snapshot();
        const freeze = copySnap(oldSnap);
        freeze.classList.add('flip-freeze');
        stage.appendChild(freeze);
        // The cover copy must be on screen before the page beneath changes,
        // and the turn's layer before the cover comes off: no flash of the next page.
        await painted(freeze);
        await engine.step(dir);
        turner.begin(dir, oldSnap, engine.snapshot(), anim);
        await turner.ready();
        freeze.remove();
        if (settings.sound) rustle();
        if (settings.haptics) setTimeout(() => haptic('light'), anim === 'curl' || anim === 'flip' ? 380 : 160);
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
    if (!drag && zoomBusy()) return;
    const sr = stage.getBoundingClientRect();
    // The page may be shrunk into a card while the controls are out.
    const k = sr.width / (stage.offsetWidth || sr.width);
    const local = { x: (e.clientX - sr.left) / k, y: (e.clientY - sr.top) / k };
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
      const grab = { x: (down.x - sr.left) / k, y: (down.y - sr.top) / k };
      drag = { dir, started: true, ready: null, cancelled: false };
      turning = true;
      if (turner.busy) turner.cancelNow();
      const oldSnap = engine.snapshot();
      const freeze = copySnap(oldSnap);
      freeze.classList.add('flip-freeze');
      stage.appendChild(freeze);
      drag.ready = painted(freeze).then(() => engine.step(dir)).then(async () => {
        turner.begin(dir, oldSnap, engine.snapshot(), anim, grab);
        await turner.ready();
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
      if (settings.haptics) haptic('light');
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
        if (confirm(`Open ${link.dataset.external} in your browser?`)) window.open(link.dataset.external, '_blank', 'noopener');
      } else if (!showFootnote(link)) {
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
    const act = () => {
      if (zoomBusy()) {
        // Zoomed in: the middle still shows the controls; the sides don't turn.
        if (zoomer!.zoomed && x >= 0.28 && x <= 0.72) setChrome(!chromeOpen);
        return;
      }
      if (x < 0.28) turn(-1);
      else if (x > 0.72) turn(1);
      else setChrome(!chromeOpen);
    };
    // Fixed pages wait a moment so a double-tap can zoom instead.
    if (!zoomer) return act();
    clearTimeout(tapTimer);
    if (e.detail >= 2) return;
    tapTimer = window.setTimeout(act, 240);
  });
  let tapTimer = 0;

  stage.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 30 && Math.abs(e.deltaX) < 30) return;
    e.preventDefault();
    if (turning || turner.busy || zoomer?.zoomed) return;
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
    let y = rect.top - ph - 14;
    const below = y < 8;
    if (below) y = rect.bottom + 14;
    popover.style.left = `${x}px`;
    popover.style.top = `${y}px`;
    popover.classList.toggle('below', below);
    popover.style.setProperty('--cx', `${Math.max(18, Math.min(pw - 18, rect.left + rect.width / 2 - x))}px`);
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

  // ---------------------------------------------------------------- footnotes
  /** Show a footnote link's note in a pop-up. Returns false for ordinary links. */
  function showFootnote(link: HTMLElement) {
    if (!reflow) return false;
    const href = link.dataset.href!;
    const label = (link.textContent || '').trim();
    const types = `${link.dataset.type || ''} ${link.closest('[data-type]')?.getAttribute('data-type') || ''}`;
    const target = reflow.linkTarget(href);
    if (!target) return false;
    const noteTypes = /\b(footnote|endnote|rearnote|note)\b/;
    const looksLikeRef = /noteref/.test(types) || !!link.closest('sup') || /^[\[(]?\s*(\d{1,3}|[*†‡§¶]|[a-z])\s*[\])]?$/i.test(label);
    const isNote = noteTypes.test(target.dataset.type || '') || !!target.closest('[data-type~="footnote"],[data-type~="endnote"],[data-type~="rearnote"],[data-type~="footnotes"],[data-type~="endnotes"]');
    if (!looksLikeRef && !isNote) return false;
    // The note is the target itself, or the paragraph / list item around an anchor.
    let note: HTMLElement = target;
    if ((target.textContent || '').trim().length < 8 || /^(a|span|sup)$/i.test(target.tagName)) note = target.closest<HTMLElement>('aside,li,dd,p,div') ?? target;
    const body = note.cloneNode(true) as HTMLElement;
    body.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    body.removeAttribute('id');
    body.querySelectorAll('img').forEach((n) => n.remove());
    // Drop the note's own back-link ("↩", or the note number pointing back to the text).
    body.querySelectorAll<HTMLElement>('[data-href]').forEach((a) => {
      const t = (a.textContent || '').trim();
      if (/^[↩↑⮌^]|^back$|^return$/i.test(t) || t === label || /^\[?\d{1,3}\]?$/.test(t)) a.remove();
    });
    const text = (body.textContent || '').trim();
    if (!text) return false;
    popover.dataset.kind = 'note';
    popover.replaceChildren(
      h('div', { class: 'footnote-body' }, ...Array.from(body.childNodes)),
      h('div', { class: 'footnote-actions' },
        h('button', { class: 'pop-btn', onclick: () => { hidePopover(); const pos = reflow.resolveHref(href); if (pos) jump(pos); } }, 'Go to note'),
        h('button', { class: 'pop-btn', onclick: () => hidePopover() }, 'Close')),
    );
    popover.classList.add('footnote');
    placePopover(link.getBoundingClientRect());
    return true;
  }

  // ---------------------------------------------------------------- quote cards
  async function shareQuote(text: string) {
    const t = THEMES[settings.theme] ?? THEMES.paper;
    const W = 1080;
    const H = 1350;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = t.bg;
    g.fillRect(0, 0, W, H);
    const fam = (FONTS[settings.font] ?? FONTS.literata).stack;
    await document.fonts?.ready;
    const quote = text.length > 600 ? text.slice(0, 600).replace(/\s+\S*$/, '') + '…' : text;
    let size = 64;
    let lines: string[] = [];
    const wrap = () => {
      g.font = `${size}px ${fam}`;
      lines = [];
      for (const para of quote.split(/\n+/)) {
        let line = '';
        for (const w of para.split(/\s+/)) {
          const tryLine = line ? `${line} ${w}` : w;
          if (g.measureText(tryLine).width > W - 220 && line) (lines.push(line), (line = w));
          else line = tryLine;
        }
        if (line) lines.push(line);
      }
    };
    for (wrap(); lines.length * size * 1.45 > H - 520 && size > 30; size -= 4) wrap();
    const lh = size * 1.45;
    let y = (H - lines.length * lh) / 2 - 40;
    g.fillStyle = t.fg;
    g.globalAlpha = 0.18;
    g.font = `220px ${fam}`;
    g.fillText('“', 90, y + 40);
    g.globalAlpha = 1;
    g.font = `${size}px ${fam}`;
    g.textBaseline = 'top';
    for (const l of lines) (g.fillText(l, 110, y), (y += lh));
    g.globalAlpha = 0.7;
    g.font = `italic 40px ${fam}`;
    g.fillText(meta.title.length > 44 ? meta.title.slice(0, 44) + '…' : meta.title, 110, y + 60);
    g.font = `36px ${fam}`;
    g.fillText(meta.author, 110, y + 116);
    g.globalAlpha = 0.35;
    g.font = `28px system-ui, sans-serif`;
    g.fillText('Quire', W - 190, H - 90);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    const caption = `“${quote}”\n— ${meta.title}, ${meta.author}`;
    if (!(await shareText(caption, meta.title, blob ?? undefined))) {
      if (blob) download(`${meta.title.replace(/[^\w ]+/g, '').trim() || 'quote'} — quote.png`, blob, 'image/png');
      else (navigator.clipboard?.writeText(caption), toast('Quote copied'));
    }
  }

  function context(start: number, end: number) {
    return sentenceAround(reflow!.book.chapters[reflow!.chapter].text, start, end);
  }

  function showSelectionMenu(info: { start: number; end: number; text: string; rect: DOMRect }) {
    popover.dataset.kind = 'sel';
    const oneWord = /^[\p{L}'’-]+$/u.test(info.text);
    popover.classList.remove('footnote');
    const def = oneWord && settings.quickDefine ? h('div', { class: 'pop-def' }, h('span', { class: 'muted' }, '…')) : null;
    if (def) {
      quickDefine(info.text).then((d) => {
        if (!def.isConnected && popover.dataset.kind !== 'sel') return;
        if (!d) return def.replaceChildren(h('span', { class: 'muted' }, 'No definition found offline.'));
        def.replaceChildren(h('strong', null, d.word), ' ', h('em', null, d.pos), ' ', d.def.length > 160 ? d.def.slice(0, 160) + '…' : d.def);
        placePopover(info.rect);
      });
    }
    const act = (ic: string, label: string, fn: () => void) => h('button', { class: 'pop-act', onclick: fn }, icon(ic, 19), h('span', null, label));
    popover.replaceChildren(
      ...(def ? [def] : []),
      h('div', { class: 'pop-row' },
        h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { class: `swatch sw-${c}`, 'aria-label': `Highlight ${c}`, onclick: () => addHighlight(info, c) }))),
        h('span', { class: 'sep' }),
        h('button', { class: 'pop-ico', 'aria-label': 'Highlight with a note', title: 'Note', onclick: () => addHighlight(info, 'yellow', true) }, icon('note', 18))),
      h('div', { class: 'pop-actions' },
        act(oneWord ? 'book' : 'globe', oneWord ? 'Define' : 'Look up', () => (clearSelection(), lookupSheet(info.text, { context: context(info.start, info.end), bookId: meta.id, bookTitle: meta.title }))),
        act('copy', 'Copy', () => (navigator.clipboard?.writeText(info.text), clearSelection(), toast('Copied'))),
        act('search', 'Search', () => (clearSelection(), openSearch(info.text))),
        ...(canListen ? [act('speak', 'Listen', () => (speaking && pause(), listening ? play() : startListening()))] : []),
        ...(oneWord ? [] : [act('share', 'Share', () => (clearSelection(), shareQuote(info.text)))])),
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

  const hAct = (ic: string, label: string, fn: () => void) => h('button', { class: 'pop-act', onclick: fn }, icon(ic, 19), h('span', null, label));
  function showHighlightMenu(a: Annotation, rect: DOMRect) {
    popover.dataset.kind = 'hl';
    popover.classList.remove('footnote');
    popover.replaceChildren(
      h('div', { class: 'pop-row' },
        h('div', { class: 'swatches' }, ...COLORS.map((c) => h('button', { class: `swatch sw-${c} ${a.color === c ? 'on' : ''}`, 'aria-label': c, onclick: async () => ((a.color = c), await db.put('annotations', a), reflow!.refreshMarks(), hidePopover()) })))),
      h('div', { class: 'pop-actions' },
        hAct('note', a.note ? 'Edit note' : 'Note', () => (hidePopover(), editNote(a))),
        hAct('copy', 'Copy', () => (navigator.clipboard?.writeText(a.text), hidePopover(), toast('Copied'))),
        hAct('share', 'Share', () => (hidePopover(), shareQuote(a.text))),
        hAct('trash', 'Remove', () => removeAnnotation(a))),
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
            a.kind === 'highlight' ? iconBtn('share', 'Share as a quote card', () => shareQuote(a.text)) : null,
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

  // ---------------------------------------------------------------- listen (read aloud)
  let utterGen = 0;
  let sleepAt = 0; // ms timestamp, 0 = off; -1 = end of chapter
  let sleepTimer = 0;
  let ttsChapter = -1;
  let lastSentence: Position | null = null;
  let speechFails = 0;
  const RATES = [0.8, 1, 1.2, 1.4, 1.7, 2];
  const SLEEPS: [number, string][] = [[0, 'Off'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [-1, 'End of chapter']];
  const CPS = 14.5; // characters spoken per second at 1×, for time estimates
  const rateBtn = h('button', { class: 'tts-chip', title: 'Speed', onclick: () => cycleRate() });
  const sleepBtn = h('button', { class: 'tts-chip', title: 'Sleep timer', onclick: () => cycleSleep() }, icon('timer', 16), h('span'));
  const voiceBtn = h('button', { class: 'tts-chip voice-chip', title: 'Voice', onclick: () => openVoices() }, icon('speak', 16), h('span', null, 'Voice'));
  const voiceLang = () => reflow?.book.language || 'en';
  async function openVoices() {
    const voices = await speaker.voices(voiceLang());
    const list = h('div', { class: 'voice-list' });
    const pick = (id: string) => {
      persistQuietly({ ttsVoice: id });
      render();
      renderVoiceChip(voices);
      // Hear the new voice straight away.
      if (speaking) speakFrom(lastSentence ?? engine.position());
    };
    const row = (id: string, name: string, sub: string) => h('button', { class: `voice-row ${settings.ttsVoice === id ? 'on' : ''}`, onclick: () => pick(id) },
      h('span', { class: 'voice-dot' }), h('span', { class: 'voice-name' }, name, h('small', null, sub)));
    const render = () => list.replaceChildren(
      row('', 'Phone default', 'The voice set in your phone’s text-to-speech settings'),
      ...voices.map((v) => row(v.id, v.name, /online/i.test(v.name) ? 'Needs internet' : 'Works offline')));
    render();
    sheet('Voice', h('div', null,
      voices.length ? null : h('p', { class: 'muted small' }, 'No other voices for this book’s language were found. Install more in your phone’s text-to-speech settings.'),
      list), { side: 'bottom' });
  }
  function renderVoiceChip(voices?: { id: string; name: string }[]) {
    const label = voiceBtn.lastChild as HTMLElement;
    if (!settings.ttsVoice) return (label.textContent = 'Voice');
    const set = (vs: { id: string; name: string }[]) => (label.textContent = (vs.find((v) => v.id === settings.ttsVoice)?.name ?? 'Voice').replace(/\s*\(online\)/i, '').slice(0, 18));
    if (voices) set(voices);
    else void speaker.voices(voiceLang()).then(set);
  }
  const hl = (globalThis as any).CSS?.highlights as Map<string, unknown> | undefined;
  const HighlightCtor = (globalThis as any).Highlight as (new (...r: Range[]) => unknown) | undefined;
  const clearSpeechMarks = () => (hl?.delete('tts-word'), hl?.delete('tts-sentence'));

  // Mini player, floating over the page.
  const playIcon = () => icon(speaking ? 'pause' : 'play', 20);
  const miniPlay = h('button', { class: 'mini-play', 'aria-label': 'Play or pause', onclick: () => togglePlay() });
  const miniSub = h('span');
  const miniFill = h('span');
  const mini = h('div', { class: 'mini-player', hidden: true },
    h('button', { class: 'mini-open', title: 'Open player', onclick: () => openPlayer() },
      h('div', { class: 'mini-cover' }, cover(meta, 'sm')),
      h('div', { class: 'mini-text' }, h('strong', null, meta.title), miniSub)),
    iconBtn('rewind', 'Previous sentence', () => skip(-1)),
    miniPlay,
    iconBtn('forward', 'Next sentence', () => skip(1)),
    iconBtn('close', 'Stop listening', () => stopListening()),
    h('div', { class: 'mini-bar' }, miniFill));

  // Full player: the book sits in a little listening device.
  const bigPlay = h('button', { class: 'big-play', 'aria-label': 'Play or pause', onclick: () => togglePlay() });
  const pScrub = h('input', { type: 'range', min: 0, max: 1, step: 1, class: 'scrub', 'aria-label': 'Position in chapter' }) as HTMLInputElement;
  const tElapsed = h('span');
  const tLeft = h('span');
  const pChapter = h('p', { class: 'player-chapter' });
  const player = h('div', { class: 'player', hidden: true, role: 'dialog', 'aria-label': 'Listening' },
    h('div', { class: 'player-top' },
      iconBtn('down', 'Back to the page', () => closePlayer()),
      h('span', { class: 'player-kicker' }, 'Now listening'),
      iconBtn('toc', 'Chapters', () => openToc())),
    h('div', { class: 'device' },
      h('div', { class: 'grille', 'aria-hidden': 'true' }),
      h('div', { class: 'device-cover' }, cover(meta, 'lg')),
      h('div', { class: 'device-pad' },
        iconBtn('skipPrev', 'Previous chapter', () => skipChapter(-1)),
        iconBtn('rewind', 'Previous sentence', () => skip(-1)),
        bigPlay,
        iconBtn('forward', 'Next sentence', () => skip(1)),
        iconBtn('skipNext', 'Next chapter', () => skipChapter(1)))),
    h('div', { class: 'player-meta' }, h('h2', null, meta.title), h('p', { class: 'muted' }, meta.author), pChapter),
    h('div', { class: 'player-scrub' }, pScrub, h('div', { class: 'player-times' }, tElapsed, tLeft)),
    h('div', { class: 'player-chips' }, rateBtn, voiceBtn, sleepBtn));
  el.append(mini, player);

  pScrub.addEventListener('input', () => {
    tElapsed.textContent = clock(+pScrub.value / (CPS * settings.ttsRate));
  });
  pScrub.addEventListener('change', () => {
    if (!reflow) return;
    const c = lastSentence?.chapter ?? reflow.chapter;
    const starts = sentenceStarts(c);
    let i = 0;
    while (i + 1 < starts.length && starts[i + 1] <= +pScrub.value) i++;
    void seek({ chapter: c, offset: starts[i] ?? 0 });
  });

  const clock = (sec: number) => {
    sec = Math.max(0, Math.round(sec));
    const hh = Math.floor(sec / 3600);
    const mm = Math.floor((sec % 3600) / 60);
    const ss = String(sec % 60).padStart(2, '0');
    return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };

  function renderPlayer() {
    rateBtn.textContent = `${settings.ttsRate}×`;
    const label = sleepAt === -1 ? 'Chapter' : sleepAt ? `${Math.max(1, Math.round((sleepAt - Date.now()) / 60000))}m` : 'Off';
    (sleepBtn.lastChild as HTMLElement).textContent = label;
    sleepBtn.classList.toggle('on', !!sleepAt);
    miniPlay.replaceChildren(playIcon());
    bigPlay.replaceChildren(icon(speaking ? 'pause' : 'play', 30));
    el.classList.toggle('speaking', speaking);
    if (!reflow) return;
    const pos = lastSentence ?? engine.position();
    const len = reflow.book.chapters[pos.chapter]?.text.length || 1;
    const cps = CPS * settings.ttsRate;
    const chap = engine.chapterLabel(pos) || `Part ${pos.chapter + 1}`;
    miniSub.textContent = `${chap} · ${clock((len - pos.offset) / cps)} left`;
    pChapter.textContent = chap;
    miniFill.style.width = `${(pos.offset / len) * 100}%`;
    pScrub.max = String(len);
    if (document.activeElement !== pScrub) pScrub.value = String(pos.offset);
    tElapsed.textContent = clock(pos.offset / cps);
    tLeft.textContent = `−${clock((len - pos.offset) / cps)}`;
  }
  function cycleRate() {
    const i = RATES.indexOf(settings.ttsRate);
    persistQuietly({ ttsRate: RATES[(i + 1) % RATES.length] });
    renderPlayer();
    // Restart the current sentence at the new speed.
    if (speaking) speakFrom(lastSentence ?? engine.position());
  }
  function cycleSleep() {
    const cur = sleepAt === -1 ? -1 : sleepAt ? SLEEPS.findIndex(([m]) => m > 0 && sleepAt - Date.now() <= m * 60000) : 0;
    const [m, label] = SLEEPS[(Math.max(0, cur) + 1) % SLEEPS.length];
    clearTimeout(sleepTimer);
    sleepAt = m === -1 ? -1 : m ? Date.now() + m * 60000 : 0;
    ttsChapter = engine.position().chapter;
    if (m > 0) sleepTimer = window.setTimeout(() => (pause(), toast('Sleep timer — paused.')), m * 60000);
    toast(m ? `Sleep timer: ${label}` : 'Sleep timer off');
    renderPlayer();
  }
  const barTick = window.setInterval(() => listening && sleepAt > 0 && renderPlayer(), 30000);

  // Sentence starts per chapter, for skipping and seeking.
  const SENT = /[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g;
  const startsCache = new Map<number, number[]>();
  function sentenceStarts(chapter: number) {
    let a = startsCache.get(chapter);
    if (a) return a;
    const text = reflow!.book.chapters[chapter].text;
    a = [];
    for (const m of text.matchAll(SENT)) if (m[0].trim()) a.push(m.index! + (m[0].length - m[0].trimStart().length));
    startsCache.set(chapter, a);
    return a;
  }

  function startListening() {
    if (!canListen) return;
    listening = true;
    mini.hidden = false;
    el.classList.add('listening');
    updateDock();
    if (!speaking) play();
  }
  function stopListening() {
    if (!listening) return updateDock();
    pause();
    listening = false;
    clearTimeout(sleepTimer);
    sleepAt = 0;
    clearSpeechMarks();
    mini.hidden = true;
    closePlayer();
    el.classList.remove('listening');
    updateDock();
  }
  function togglePlay() {
    speaking ? pause() : play();
  }
  function play() {
    if (!reflow) return;
    speaking = true;
    if (settings.keepAwake) keepAwake(true);
    // Start at the selection, else where speech paused if it's on this page, else the top of the page.
    const info = selectionInfo();
    clearSelection();
    const [a, b] = reflow.pageRange();
    const resume = lastSentence && lastSentence.chapter === reflow.chapter && lastSentence.offset >= a && lastSentence.offset < b;
    speakFrom(info ? { chapter: reflow.chapter, offset: info.start } : resume ? lastSentence! : engine.position());
    renderPlayer();
  }
  function pause() {
    if (!speaking) return;
    speaking = false;
    utterGen++;
    speaker.stop();
    hl?.delete('tts-word');
    renderPlayer();
    // Remember where speech stopped so reading picks up there.
    if (lastSentence) persist();
  }
  async function seek(pos: Position) {
    if (!reflow) return;
    lastSentence = pos;
    const [a, b] = reflow.pageRange();
    if (pos.chapter !== reflow.chapter || pos.offset < a || pos.offset >= b) {
      await engine.goTo(pos);
      afterMove(0);
    }
    if (speaking) speakFrom(pos);
    else {
      const starts = sentenceStarts(pos.chapter);
      const next = starts.find((x) => x > pos.offset) ?? reflow.book.chapters[pos.chapter].text.length;
      const r = reflow.rangeFor(pos.offset, next);
      if (hl && HighlightCtor && r) hl.set('tts-sentence', new HighlightCtor(r));
      renderPlayer();
    }
  }
  function skip(dir: 1 | -1) {
    if (!reflow) return;
    const cur = lastSentence ?? engine.position();
    const starts = sentenceStarts(cur.chapter);
    let i = -1;
    starts.forEach((x, k) => x <= cur.offset && (i = k));
    const j = i + dir;
    if (j >= 0 && j < starts.length) return seek({ chapter: cur.chapter, offset: starts[j] });
    skipChapter(dir);
  }
  function skipChapter(dir: 1 | -1) {
    if (!reflow) return;
    const cur = lastSentence ?? engine.position();
    const c = dir === -1 && cur.offset > 200 ? cur.chapter : cur.chapter + dir;
    if (c < 0 || c >= reflow.book.chapters.length) return;
    void seek({ chapter: c, offset: sentenceStarts(c)[0] ?? 0 });
  }
  function openPlayer() {
    renderPlayer();
    renderVoiceChip();
    player.hidden = false;
    requestAnimationFrame(() => player.classList.add('open'));
  }
  function closePlayer() {
    if (player.hidden) return;
    player.classList.remove('open');
    setTimeout(() => !player.classList.contains('open') && (player.hidden = true), 380);
  }

  let following = false;
  async function followTo(offset: number, chapter: number) {
    if (following || !reflow || reflow.chapter !== chapter) return;
    following = true;
    try {
      while (offset >= reflow.pageRange()[1] && engine.canStep(1) && reflow.chapter === chapter) {
        if (settings.anim !== 'none' && !reducedMotion() && !document.hidden && player.hidden) await turn(1);
        else (await engine.step(1), afterMove(1));
      }
    } finally {
      following = false;
    }
  }
  function speakFrom(pos: Position) {
    if (!reflow || !speaking) return;
    const gen = ++utterGen;
    speaker.stop();
    const chapter = pos.chapter;
    const text = reflow.book.chapters[chapter].text;
    // Speak sentence by sentence so the page can follow along.
    const re = new RegExp(SENT.source, 'g');
    re.lastIndex = pos.offset;
    const next = async () => {
      if (gen !== utterGen || !speaking) return;
      const m = re.exec(text);
      if (!m || !m[0].trim()) {
        if (sleepAt === -1) return (pause(), toast('Sleep timer — end of chapter.'));
        if (reflow.chapter < reflow.book.chapters.length - 1) {
          await engine.goTo({ chapter: chapter + 1, offset: 0 });
          afterMove(1);
          return speakFrom(engine.position());
        }
        return pause();
      }
      const lead = m[0].length - m[0].trimStart().length;
      const start = m.index + lead;
      const sentence = m[0].trim();
      lastSentence = { chapter, offset: start };
      renderPlayer();
      await followTo(start, chapter);
      if (gen !== utterGen) return;
      if (hl && HighlightCtor) {
        const r = reflow.rangeFor(start, start + sentence.length);
        if (r) hl.set('tts-sentence', new HighlightCtor(r));
      }
      const began = performance.now();
      await speaker.speak(sentence, {
        lang: reflow.book.language || 'en',
        rate: settings.ttsRate,
        voice: settings.ttsVoice || undefined,
        onWord: (i, len) => {
          if (gen !== utterGen) return;
          const at = start + i;
          if (at >= reflow.pageRange()[1]) void followTo(at, chapter);
          if (hl && HighlightCtor) {
            const r = reflow.rangeFor(at, at + len);
            if (r) hl.set('tts-word', new HighlightCtor(r));
          }
        },
      });
      hl?.delete('tts-word');
      if (gen !== utterGen) return;
      // A speech engine that fails at once would race through the book.
      if (sentence.length > 24 && performance.now() - began < 60) {
        if (++speechFails >= 3) return (pause(), (speechFails = 0), toast('Speech isn’t working on this device — check its text-to-speech settings.', 6000));
      } else speechFails = 0;
      next();
    };
    next();
  }

  // ---------------------------------------------------------------- end of book
  function showEndCard() {
    if (el.querySelector('.end-card')) return;
    const first = !meta.finished;
    meta.finished = true;
    meta.progress = 1;
    meta.finishedAt ??= Date.now();
    db.put('books', meta);
    if (first && settings.haptics) haptic('medium');
    const hls = annotations.filter((a) => a.kind === 'highlight').length;
    const notes = annotations.filter((a) => a.note).length;
    const days = meta.startedAt ? Math.max(1, Math.round((meta.finishedAt - meta.startedAt) / 86400000)) : 0;
    const stat = (v: string, l: string) => h('div', { class: 'end-stat' }, h('strong', null, v), h('span', null, l));
    const stars = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Your rating' });
    const renderStars = () => stars.replaceChildren(...[1, 2, 3, 4, 5].map((n) =>
      h('button', { class: (meta.rating ?? 0) >= n ? 'on' : '', 'aria-label': `${n} star${n > 1 ? 's' : ''}`, onclick: () => ((meta.rating = n), db.put('books', meta), renderStars(), settings.haptics && haptic('select')) }, icon('star', 26))));
    renderStars();
    const author = meta.author && meta.author !== 'Unknown' ? meta.author : '';
    const card = h('div', { class: 'end-card' },
      h('div', { class: 'end-mark' }, icon('sparkle', 28)),
      h('h2', null, 'The end.'),
      h('p', null, `You finished `, h('em', null, meta.title), '.'),
      h('div', { class: 'end-stats' },
        stat(fmtMinutes((meta.readingMs ?? 0) / 60000) || '—', 'reading'),
        days ? stat(String(days), days === 1 ? 'day' : 'days') : null,
        reflow ? stat(String(hls), hls === 1 ? 'highlight' : 'highlights') : null,
        notes ? stat(String(notes), notes === 1 ? 'note' : 'notes') : null),
      h('p', { class: 'muted small' }, 'How was it?'),
      stars,
      h('div', { class: 'dialog-actions wrap' },
        h('button', { class: 'btn ghost', onclick: () => card.remove() }, 'Stay here'),
        hls ? h('button', { class: 'btn ghost', onclick: () => exportNotes() }, 'Export highlights') : null,
        author ? h('button', { class: 'btn ghost', onclick: () => { localStorage.setItem('quire.discoverSearch', author); exit(); location.hash = '#/discover'; } }, `More by ${author.split(',')[0]}`) : null,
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
    if (el.clientWidth > el.clientHeight) hint?.remove();
    clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(async () => {
      turner.cancelNow();
      await engine.layout();
      refresh();
    }, 120);
  };
  const LAYOUT_KEYS = ['font', 'fontSize', 'lineHeight', 'margin', 'justify', 'hyphenate', 'paraSpacing', 'layout', 'dropCaps'] as const;
  let lastLayoutSig = LAYOUT_KEYS.map((k) => settings[k]).join('|');
  let lastDevice = `${settings.keepAwake}|${settings.volumeKeys}`;
  const offSettings = onSettings(() => {
    const dev = `${settings.keepAwake}|${settings.volumeKeys}`;
    if (dev !== lastDevice) {
      lastDevice = dev;
      keepAwake(settings.keepAwake);
      volumeKeysTurnPages(settings.volumeKeys, (d) => turn(d));
    }
    const sig = LAYOUT_KEYS.map((k) => settings[k]).join('|');
    if (sig !== lastLayoutSig) {
      lastLayoutSig = sig;
      relayout();
    }
    refresh();
  });
  // Coming back to the app: take the wake lock again.
  const onVisible = () => !document.hidden && settings.keepAwake && keepAwake(true);
  document.addEventListener('visibilitychange', onVisible);
  const ro = new ResizeObserver(relayout);
  ro.observe(stage);

  let exited = false;
  function exit() {
    if (exited) return;
    exited = true;
    activeReader.close = null;
    stopListening();
    speaker.stop();
    clearInterval(ticker);
    clearInterval(barTick);
    keepAwake(false);
    volumeKeysTurnPages(false);
    if (meta.orientation) {
      void lockRotation(settings.rotation);
      if (!native && document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    }
    document.removeEventListener('visibilitychange', onVisible);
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
  // Opened from the notes page: go to that passage (with a way back).
  const want = sessionStorage.getItem('quire.jump');
  if (want) {
    sessionStorage.removeItem('quire.jump');
    try {
      const j = JSON.parse(want);
      if (j.id === meta.id) await jump({ chapter: j.chapter, offset: j.offset }, reflow ? j.end : undefined);
    } catch {
      /* ignore */
    }
  }
  persist();
  refresh();
  applyOrientation();
  setTimeout(maybeHintRotate, 900);
  setChrome(!meta.position);
  if (!meta.position) setTimeout(() => setChrome(false), 2200);
}
