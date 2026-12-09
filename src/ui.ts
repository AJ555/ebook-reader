// Small DOM helpers, icons, toasts and sheets.

type Attrs = Record<string, any>;
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K];
export function h(tag: string, attrs?: Attrs | null, ...children: Child[]): HTMLElement;
export function h(tag: string, attrs: Attrs | null = null, ...children: Child[]) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) {
          if (sk.startsWith('--')) el.style.setProperty(sk, String(sv));
          else (el.style as any)[sk] = sv;
        }
      }
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

const P: Record<string, string> = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  home: '<path d="M4 10.5L12 4l8 6.5V20h-5.5v-5.5h-5V20H4z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.6"/>',
  shelf: '<path d="M3 20.5h18"/><rect x="5" y="6" width="3.2" height="14.5" rx=".6"/><rect x="9.6" y="4" width="3.2" height="16.5" rx=".6"/><path d="M15 7.2l3-.8 3.4 13.6-3 .8z"/>',
  next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  toc: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  type: '<path d="M4 19l5-14 5 14M6 14h6M15 19l3-8 3 8M16 16.5h4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  bookmark: '<path d="M7 4h10v16l-5-4-5 4z"/>',
  note: '<path d="M5 4h14v12l-4 4H5z"/><path d="M15 20v-4h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  words: '<path d="M5 5h9a4 4 0 014 4v10H9a4 4 0 01-4-4z"/><path d="M9 9h5M9 13h5"/>',
  library: '<path d="M5 4v16M10 4v16M15 5l4 15"/>',
  speak: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  rewind: '<path d="M11.5 7l-6 5 6 5zM19.5 7l-6 5 6 5z"/>',
  forward: '<path d="M12.5 7l6 5-6 5zM4.5 7l6 5-6 5z"/>',
  skipPrev: '<path d="M6 5.5v13M18.5 6l-9 6 9 6z"/>',
  skipNext: '<path d="M18 5.5v13M5.5 6l9 6-9 6z"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0116 0v3"/><rect x="3.5" y="14" width="4" height="6.5" rx="1.5"/><rect x="16.5" y="14" width="4" height="6.5" rx="1.5"/>',
  xray: '<circle cx="12" cy="12" r="3"/><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12z"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V5h10"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
  translate: '<path d="M4 6h9M8.5 4v2c0 4-2 7-5 8.5M6 10c1 2 3 3.5 6 4.5"/><path d="M13 20l4-9 4 9M14.3 17h5.4"/>',
  book: '<path d="M4 5a2 2 0 012-2h13v15H6a2 2 0 00-2 2z"/><path d="M4 20a2 2 0 002 2h13v-4"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 019.5 5 7.5 7.5 0 1019 14.5z"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5c1.8 2 5.2 2 7 0"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="2.4"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 16l5-5 4 4 3-3 5 5"/><circle cx="15.5" cy="9" r="1.5"/>',
  quote: '<path d="M7 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  share: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a1 1 0 001 1h12a1 1 0 001-1v-7"/>',
  timer: '<circle cx="12" cy="13.5" r="7"/><path d="M12 9.5v4l2.5 1.5M9.5 3h5"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  rotate: '<path d="M4 12a8 8 0 0113.7-5.7L20 8.5M20 4v4.5h-4.5"/><path d="M20 12a8 8 0 01-13.7 5.7L4 15.5M4 20v-4.5h4.5"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M8.5 11h5M11 8.5v5"/>',
};

export function icon(name: keyof typeof P | string, size = 20) {
  const span = document.createElement('span');
  span.className = 'ico';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? ''}</svg>`;
  return span;
}

export function iconBtn(name: string, label: string, onclick: (e: MouseEvent) => void, extra = '') {
  return h('button', { class: `icon-btn ${extra}`, 'aria-label': label, title: label, onclick }, icon(name));
}

let toastTimer = 0;
export function toast(msg: string, ms = 2600) {
  let el = document.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = h('div', { class: 'toast', role: 'status' });
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), ms);
}

/** A side panel (desktop) / bottom sheet (mobile). Returns a close function. */
export function sheet(title: string, body: HTMLElement, opts: { side?: 'left' | 'right' | 'bottom'; wide?: boolean; onClose?: () => void } = {}) {
  closeSheets();
  const side = opts.side ?? 'right';
  const close = () => {
    panel.classList.remove('open');
    scrim.classList.remove('open');
    setTimeout(() => wrap.remove(), 320);
    document.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  const scrim = h('div', { class: 'scrim', onclick: close });
  const panel = h('aside', { class: `sheet sheet-${side} ${opts.wide ? 'wide' : ''}`, role: 'dialog', 'aria-label': title },
    h('header', { class: 'sheet-head' }, h('h2', null, title), iconBtn('close', 'Close', close)),
    h('div', { class: 'sheet-body' }, body),
  );
  const wrap = h('div', { class: 'sheet-wrap' }, scrim, panel);
  (wrap as any)._close = close;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => {
    panel.classList.add('open');
    scrim.classList.add('open');
  });
  document.addEventListener('keydown', onKey, true);
  return close;
}

export function closeSheets() {
  document.querySelectorAll('.sheet-wrap').forEach((w) => (w as any)._close?.());
}

export function confirmDialog(message: string, okLabel = 'Delete'): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      wrap.remove();
      resolve(v);
    };
    const wrap = h('div', { class: 'dialog-wrap' },
      h('div', { class: 'dialog', role: 'alertdialog' },
        h('p', null, message),
        h('div', { class: 'dialog-actions' },
          h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Cancel'),
          h('button', { class: 'btn danger', onclick: () => done(true) }, okLabel),
        ),
      ),
    );
    document.body.appendChild(wrap);
  });
}

export function fmtMinutes(min: number) {
  if (!isFinite(min) || min <= 0) return '0 min';
  if (min < 1) return 'under a minute';
  if (min < 60) return `${Math.round(min)} min`;
  const hrs = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${hrs} h ${m} min` : `${hrs} h`;
}

export function download(name: string, text: string | Blob, type = 'text/markdown') {
  // On a phone this opens the share sheet (save to Files, Drive, email…).
  import('./native').then(({ saveFile }) => saveFile(name, text, type)).catch(() => toast('Could not save the file.'));
}

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
