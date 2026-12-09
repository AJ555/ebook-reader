// Dictionary, Wikipedia and translation lookups (free, keyless public APIs),
// plus the vocabulary builder that remembers every word you look up.
import { db, uid, type VocabWord } from './db';
import { escapeHtml, h, sheet } from './ui';

// ---------------------------------------------------------------- offline dictionary
// WordNet 3.1 (Princeton), split by first letter into public/dict/<letter>.json.
type Sense = [pos: string, def: string, ex?: string];
const shards = new Map<string, Promise<Record<string, Sense[]> | null>>();
function shard(k: string) {
  let p = shards.get(k);
  if (!p) {
    p = fetch(`./dict/${k}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    shards.set(k, p);
    p.then((v) => v || shards.delete(k));
  }
  return p;
}

/** Dictionary forms a word might come from ("running" → run, "wolves" → wolf). */
export function lemmas(word: string): string[] {
  const w = word.toLowerCase().replace(/[’']s$/, '').replace(/[’']/g, "'");
  const out = [w];
  const add = (x: string) => x.length > 1 && !out.includes(x) && out.push(x);
  const rules: [RegExp, string][] = [
    [/ies$/, 'y'], [/ves$/, 'f'], [/ves$/, 'fe'], [/(ss|sh|ch|x|z|o)es$/, '$1'], [/s$/, ''],
    [/ied$/, 'y'], [/([^aeiou])\1ed$/, '$1'], [/ed$/, 'e'], [/ed$/, ''],
    [/([^aeiou])\1ing$/, '$1'], [/ing$/, 'e'], [/ing$/, ''],
    [/ier$/, 'y'], [/iest$/, 'y'], [/([^aeiou])\1er$/, '$1'], [/([^aeiou])\1est$/, '$1'], [/er$/, ''], [/est$/, ''], [/er$/, 'e'], [/est$/, 'e'],
    [/ly$/, ''], [/ily$/, 'y'], [/men$/, 'man'], [/eth$/, ''], [/est$/, ''], [/'d$/, ''],
  ];
  for (const [re, rep] of rules) if (re.test(w)) add(w.replace(re, rep));
  return out;
}

async function offlineDefine(word: string) {
  for (const l of lemmas(word)) {
    const k = /^[a-z]/.test(l) ? l[0] : '_';
    const d = await shard(k);
    const senses = d?.[l];
    if (senses?.length) return { word: l, senses };
  }
  return null;
}

function renderSenses(word: string, senses: Sense[], phon = '') {
  const byPos = new Map<string, Sense[]>();
  for (const s of senses) byPos.set(s[0], [...(byPos.get(s[0]) ?? []), s]);
  const parts = [...byPos].map(([pos, ss]) => `<div class="def-pos">${escapeHtml(pos)}</div><ol>${ss
    .map((d) => `<li>${escapeHtml(d[1])}${d[2] ? `<div class="def-ex">“${escapeHtml(d[2])}”</div>` : ''}</li>`).join('')}</ol>`);
  return `<div class="def-word">${escapeHtml(word)} <span class="def-phon">${escapeHtml(phon)}</span></div>${parts.join('')}`;
}

/** A definition: the offline dictionary first, then the online one for anything it lacks. */
export async function define(word: string): Promise<{ html: string; short: string; source: 'offline' | 'online' } | null> {
  const off = await offlineDefine(word);
  if (off) {
    const s = off.senses[0];
    return { html: renderSenses(off.word, off.senses), short: `${s[0]}: ${s[1]}`, source: 'offline' };
  }
  try {
    const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
    if (!r.ok) return null;
    const data = await r.json();
    if (!Array.isArray(data) || !data.length) return null;
    const e = data[0];
    const phon = e.phonetic || e.phonetics?.find((p: any) => p.text)?.text || '';
    const senses: Sense[] = (e.meanings || []).slice(0, 4).flatMap((m: any) => (m.definitions || []).slice(0, 3).map((d: any) => [m.partOfSpeech || '', d.definition, d.example] as Sense));
    if (!senses.length) return null;
    return { html: renderSenses(e.word, senses, phon), short: `${senses[0][0]}: ${senses[0][1]}`, source: 'online' };
  } catch {
    return null;
  }
}

/** One-line definition for the quick-define popover. */
export async function quickDefine(word: string) {
  const off = await offlineDefine(word);
  if (off) return { word: off.word, pos: off.senses[0][0], def: off.senses[0][1] };
  const d = await define(word);
  if (!d) return null;
  const [pos, ...rest] = d.short.split(': ');
  return { word, pos, def: rest.join(': ') };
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

export { saveVocab };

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
          if (d.source === 'offline') body.appendChild(h('p', { class: 'muted small def-src' }, 'From WordNet® 3.1, Princeton University — works offline.'));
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
      body.replaceChildren(h('p', { class: 'muted' }, 'You appear to be offline. Wikipedia and translation need an internet connection.'));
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
