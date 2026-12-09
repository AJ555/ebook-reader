// Dictionary, Wikipedia and translation lookups (free, keyless public APIs),
// plus the vocabulary builder that remembers every word you look up.
import { db, uid, type VocabWord } from './db';
import { escapeHtml, h, sheet } from './ui';

export async function define(word: string): Promise<{ html: string; short: string } | null> {
  const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
  if (!r.ok) return null;
  const data = await r.json();
  if (!Array.isArray(data) || !data.length) return null;
  const e = data[0];
  const phon = e.phonetic || e.phonetics?.find((p: any) => p.text)?.text || '';
  let short = '';
  const parts = (e.meanings || []).slice(0, 4).map((m: any) => {
    const defs = (m.definitions || []).slice(0, 3);
    if (!short && defs[0]) short = `${m.partOfSpeech}: ${defs[0].definition}`;
    return `<div class="def-pos">${escapeHtml(m.partOfSpeech || '')}</div><ol>${defs
      .map((d: any) => `<li>${escapeHtml(d.definition)}${d.example ? `<div class="def-ex">“${escapeHtml(d.example)}”</div>` : ''}</li>`)
      .join('')}</ol>`;
  });
  return { html: `<div class="def-word">${escapeHtml(e.word)} <span class="def-phon">${escapeHtml(phon)}</span></div>${parts.join('')}`, short };
}

async function wiki(term: string) {
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term.replace(/\s+/g, '_'))}`);
  if (!r.ok) return null;
  const d = await r.json();
  if (d.type === 'disambiguation' || !d.extract) return d.extract ? { title: d.title, text: d.extract, url: d.content_urls?.desktop?.page } : null;
  return { title: d.title as string, text: d.extract as string, url: d.content_urls?.desktop?.page as string };
}

const LANGS: [string, string][] = [['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['zh-CN', 'Chinese'], ['ar', 'Arabic'], ['ru', 'Russian']];

async function translate(text: string, to: string) {
  const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 480))}&langpair=en|${to}`);
  if (!r.ok) return null;
  const d = await r.json();
  return (d.responseData?.translatedText as string) || null;
}

export function lookupSheet(term: string, ctx: { context: string; bookId: string; bookTitle: string }) {
  const isWord = /^[\p{L}'’-]+$/u.test(term) && term.length < 40;
  const tabs = h('div', { class: 'tabs' });
  const body = h('div', { class: 'lookup-body' });
  const show = async (tab: 'dict' | 'wiki' | 'tr') => {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    body.replaceChildren(h('div', { class: 'loading' }, h('span'), h('span'), h('span')));
    try {
      if (tab === 'dict') {
        const d = await define(term);
        if (!d) body.replaceChildren(h('p', { class: 'muted' }, `No dictionary entry for “${term}”.`));
        else {
          body.innerHTML = d.html;
          saveVocab(term, ctx, d.short);
        }
      } else if (tab === 'wiki') {
        const w = await wiki(term);
        body.replaceChildren(
          w ? h('div', null, h('div', { class: 'def-word' }, w.title), h('p', null, w.text), w.url ? h('a', { href: w.url, target: '_blank', rel: 'noopener', class: 'link' }, 'Open in Wikipedia ↗') : null)
            : h('p', { class: 'muted' }, 'No Wikipedia article found.'),
        );
      } else {
        const lang = localStorage.getItem('quire.lang') || 'es';
        const sel = h('select', { class: 'select', onchange: (e: Event) => (localStorage.setItem('quire.lang', (e.target as HTMLSelectElement).value), show('tr')) },
          ...LANGS.map(([c, n]) => h('option', { value: c, selected: c === lang }, n)));
        const t = await translate(term, lang);
        body.replaceChildren(h('div', { class: 'tr-row' }, h('span', { class: 'muted' }, 'English →'), sel), h('p', { class: 'tr-out' }, t ?? 'Translation unavailable.'));
      }
    } catch {
      body.replaceChildren(h('p', { class: 'muted' }, 'You appear to be offline. Lookups need an internet connection.'));
    }
  };
  for (const [id, label, ok] of [['dict', 'Dictionary', isWord], ['wiki', 'Wikipedia', true], ['tr', 'Translate', true]] as const) {
    if (ok) tabs.appendChild(h('button', { 'data-tab': id, onclick: () => show(id) }, label));
  }
  sheet(term.length > 40 ? term.slice(0, 40) + '…' : term, h('div', null, tabs, body), { side: 'bottom' });
  show(isWord ? 'dict' : 'wiki');
}

async function saveVocab(word: string, ctx: { context: string; bookId: string; bookTitle: string }, definition: string) {
  const key = word.toLowerCase();
  const all = await db.all<VocabWord>('vocab');
  if (all.some((v) => v.word === key && v.bookId === ctx.bookId)) return;
  await db.put('vocab', { id: uid(), word: key, context: ctx.context, bookId: ctx.bookId, bookTitle: ctx.bookTitle, definition, createdAt: Date.now() } satisfies VocabWord);
}
