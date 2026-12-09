// Global Storybooks: illustrated children's stories from the African Storybook
// project, translated into dozens of languages (including Hindi, Bengali,
// Punjabi, Gujarati, Urdu and Odia), CC BY / CC BY-NC. The stories are open
// Markdown files on GitHub with a shared image bank, served by jsDelivr; Quire
// builds a small picture-book EPUB from them on download.
import JSZip from 'jszip';
import { cachedJson, get, getJson } from './net';
import type { Item, Page, Source } from './sources';

const CDN = 'https://cdn.jsdelivr.net/gh/global-asp';
const LIST = (repo: string) => `https://data.jsdelivr.com/v1/packages/gh/global-asp/${repo}@master?structure=flat`;

/** [code, label, repository]. English and a few others live in the original source repo. */
export const GS_LANGS: [string, string, string][] = [
  ['en', 'English', 'asp-source'],
  ['hi', 'हिन्दी · Hindi', 'global-asp'],
  ['bn', 'বাংলা · Bengali', 'global-asp'],
  ['pa', 'ਪੰਜਾਬੀ · Punjabi', 'global-asp'],
  ['gu', 'ગુજરાતી · Gujarati', 'global-asp'],
  ['ur', 'اردو · Urdu', 'global-asp'],
  ['ne', 'नेपाली · Nepali', 'global-asp'],
  ['or', 'ଓଡ଼ିଆ · Odia', 'global-asp'],
  ['fr', 'Français', 'asp-source'],
  ['es', 'Español', 'global-asp'],
  ['de', 'Deutsch', 'global-asp'],
  ['it', 'Italiano', 'global-asp'],
  ['zh', '中文 · Chinese', 'global-asp'],
  ['ja', '日本語 · Japanese', 'global-asp'],
  ['ko', '한국어 · Korean', 'global-asp'],
  ['ar', 'العربية · Arabic', 'global-asp'],
  ['fa', 'فارسی · Persian', 'global-asp'],
  ['tr', 'Türkçe', 'global-asp'],
  ['vi', 'Tiếng Việt', 'global-asp'],
  ['tl', 'Tagalog', 'global-asp'],
  ['sw', 'Kiswahili', 'asp-source'],
];
const LANG_KEY = 'quire.gsLang';
export const gsLang = () => localStorage.getItem(LANG_KEY) || 'en';
export const setGsLang = (l: string) => localStorage.setItem(LANG_KEY, l);

interface Story { num: string; slug: string; path: string; repo: string; lang: string; title: string }

const titleOf = (slug: string) => {
  const t = slug.replace(/-/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

async function stories(lang: string): Promise<Story[]> {
  const repo = GS_LANGS.find((l) => l[0] === lang)?.[2] ?? 'global-asp';
  // Keep only the story file names: the full listing is large.
  const d: any = await cachedJson('gs', LIST(repo), 7, async () => ({ files: ((await getJson(LIST(repo), { timeout: 60000 })).files ?? []).filter((f: any) => f.name.endsWith('.md')).map((f: any) => ({ name: f.name })) }));
  const out: Story[] = [];
  for (const f of d.files ?? []) {
    const m = /^\/([^/]+)\/(\d{4})_(.+)\.md$/.exec(f.name);
    if (!m || m[1] !== lang) continue;
    out.push({ num: m[2], slug: m[3], path: f.name, repo, lang, title: titleOf(m[3]) });
  }
  return out.sort((a, b) => a.num.localeCompare(b.num));
}

const img = (num: string, n: number) => `${CDN}/asp-imagebank@master/medium/${num}/${String(n).padStart(2, '0')}.jpg`;

function item(s: Story): Item {
  const id = `gs:${s.lang}:${s.num}`;
  const label = GS_LANGS.find((l) => l[0] === s.lang)?.[1].split(' · ').pop() ?? s.lang;
  return {
    key: id, id, title: s.title, author: 'African Storybook', cover: img(s.num, 1), note: `Picture book · ${label}`,
    remote: {
      // Blank title and author: the story file's own (with punctuation and the writer's name) are used.
      id, title: '', author: 'Unknown author', source: 'web', format: 'epub', language: s.lang,
      collections: ['Kids', 'Picture books'], coverUrl: img(s.num, 1),
      sourceUrl: `https://github.com/global-asp/${s.repo}/blob/master${s.path}`,
      fetch: () => buildStory(s),
    },
  };
}

function paged(list: Story[], at = 0): Page {
  const n = 24;
  return { items: list.slice(at, at + n).map(item), next: at + n < list.length ? async () => paged(list, at + n) : undefined };
}

export const globalStorybooks: Source = {
  id: 'storybooks',
  name: 'Global Storybooks',
  blurb: 'Hundreds of illustrated picture books from the African Storybook project, translated into Hindi, Bengali, Punjabi, Gujarati, Urdu, Odia and dozens more languages. Free to download and keep (CC BY).',
  searchable: true,
  search: async (q) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return paged((await stories(gsLang())).filter((s) => words.every((w) => s.title.toLowerCase().includes(w))));
  },
  shelves: [
    { id: 'all', label: 'All stories', load: async () => paged(await stories(gsLang())) },
    { id: 'first', label: 'First readers', load: async () => paged((await stories(gsLang())).filter((s) => +s.num <= 60)) },
    { id: 'animals', label: 'Animal tales', load: async () => {
      // Story numbers are shared across languages, so the English titles pick them out.
      const nums = new Set((await stories('en')).filter((s) => ANIMAL.test(s.title)).map((s) => s.num));
      return paged((await stories(gsLang())).filter((s) => nums.has(s.num)));
    } },
  ],
};
const ANIMAL = /\b(animals?|anansi|goat|dog|cow|cat|lion|hare|tortoise|turtle|elephant|monkey|bird|hen|chicken|frog|snake|crocodile|hyena|fox|rabbit|giraffe|zebra|donkey|fish|spider|owl|leopard|cheetah|ostrich|baboon|buffalo|mouse|rat|cock|rooster|duck|sheep|pig|horse|camel|bee|ants?)\b/i;

// ---------------------------------------------------------------- EPUB builder

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/_(.+?)_/g, '<i>$1</i>');

async function fetchImage(url: string): Promise<ArrayBuffer | null> {
  try {
    const r = await get(url, { timeout: 30000 });
    return r.ok ? await r.arrayBuffer() : null;
  } catch {
    return null;
  }
}

async function buildStory(s: Story): Promise<Blob> {
  const r = await get(`${CDN}/${s.repo}@master${encodeURI(s.path)}`, { timeout: 30000 });
  if (!r.ok) throw new Error(`Couldn’t fetch the story (HTTP ${r.status}).`);
  const md = await r.text();
  const sections = md.split(/^\s*##\s*$/m).map((x) => x.trim());
  const title = (sections[0].split('\n')[0] || s.title).replace(/^#\s*/, '').trim();
  const meta: Record<string, string> = {};
  const last = sections[sections.length - 1];
  const isMeta = /^\*\s*\w+:/m.test(last);
  if (isMeta) for (const m of last.matchAll(/^\*\s*([^:]+):\s*(.+)$/gm)) meta[m[1].trim().toLowerCase()] = m[2].replace(/[[\]]/g, '').trim();
  const pages = sections.slice(1, isMeta ? -1 : undefined).filter(Boolean);
  const author = meta.text || meta.writer || 'African Storybook';
  const illus = meta.illustration || meta.illustrator || '';
  const license = meta.license || 'CC-BY';

  // Images: 01 is the cover, page k uses k+1. A few fetched at a time.
  const want = [1, ...pages.map((_, i) => i + 2)];
  const got = new Map<number, ArrayBuffer>();
  for (let i = 0; i < want.length; i += 6) {
    const batch = want.slice(i, i + 6);
    const bufs = await Promise.all(batch.map((n) => fetchImage(img(s.num, n))));
    batch.forEach((n, k) => bufs[k] && got.set(n, bufs[k]!));
  }

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const xhtml = (t: string, body: string) => `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${s.lang}" lang="${s.lang}"><head><title>${esc(t)}</title></head><body>${body}</body></html>`;
  const manifest: string[] = [];
  const spine: string[] = [];
  for (const [n, buf] of got) {
    zip.file(`OEBPS/img/${n}.jpg`, buf);
    manifest.push(`<item id="img${n}" href="img/${n}.jpg" media-type="image/jpeg"${n === 1 ? ' properties="cover-image"' : ''}/>`);
  }
  const pic = (n: number) => (got.has(n) ? `<img class="gs-pic" src="img/${n}.jpg" alt=""/>` : '');
  const credits = [`Story: ${author}`, illus && `Illustrations: ${illus}`, meta.translation && `Translation: ${meta.translation}`].filter(Boolean).map((c) => `<div class="gs-credit">${esc(c as string)}</div>`).join('');
  const files: [string, string][] = [
    ['cover', xhtml(title, `<div class="gs-cover">${pic(1)}<h1>${esc(title)}</h1>${credits}</div>`)],
    ...pages.map((p, i): [string, string] => [`p${i + 1}`, xhtml(`${title} ${i + 1}`, `<div class="gs-page">${pic(i + 2)}${p.split(/\n\s*\n/).map((para) => `<p class="gs-text">${inline(para.replace(/\n/g, ' '))}</p>`).join('')}</div>`)]),
    ['credits', xhtml('Credits', `<div class="gs-end"><h2>${esc(title)}</h2>${credits}<div class="gs-credit">Licence: ${esc(license.replace('-', ' '))} — share and adapt with credit.</div><div class="gs-credit">From the African Storybook project (africanstorybook.org) via Global Storybooks.</div></div>`)],
  ];
  for (const [id, html] of files) {
    zip.file(`OEBPS/${id}.xhtml`, html);
    manifest.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
  }
  zip.file('OEBPS/nav.xhtml', xhtml('Contents', `<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol><li><a href="cover.xhtml">${esc(title)}</a></li><li><a href="credits.xhtml">Credits</a></li></ol></nav>`));
  manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">gs-${s.lang}-${s.num}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:creator>${esc(author)}</dc:creator><dc:language>${s.lang}</dc:language><dc:rights>${esc(license)}</dc:rights><meta name="cover" content="img1"/></metadata><manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}
