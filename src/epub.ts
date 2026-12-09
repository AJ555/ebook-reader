// A small EPUB 3 writer for books Quire puts together itself (saved web pages).
import JSZip from 'jszip';

export interface EpubChapter {
  title: string;
  /** XHTML body content (already well-formed: use toXhtml). */
  body: string;
}
export interface EpubInput {
  id: string;
  title: string;
  author: string;
  lang: string;
  description?: string;
  source?: string;
  chapters: EpubChapter[];
  /** name (e.g. "img/3.jpg") → bytes + media type */
  images: Map<string, { data: ArrayBuffer; type: string }>;
  cover?: string; // one of the image names
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Serialise an HTML element's children as XHTML. */
export function toXhtml(el: Element) {
  const s = new XMLSerializer();
  return Array.from(el.childNodes).map((n) => s.serializeToString(n)).join('').replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
}

export async function makeEpub(b: EpubInput): Promise<Blob> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const page = (t: string, body: string) => `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${esc(b.lang)}" lang="${esc(b.lang)}"><head><title>${esc(t)}</title></head><body>${body}</body></html>`;
  const manifest: string[] = [];
  const spine: string[] = [];
  let i = 0;
  for (const [name, img] of b.images) {
    zip.file(`OEBPS/${name}`, img.data);
    manifest.push(`<item id="i${i++}" href="${esc(name)}" media-type="${img.type}"${name === b.cover ? ' properties="cover-image"' : ''}/>`);
  }
  const nav: string[] = [];
  b.chapters.forEach((c, k) => {
    const id = `c${k + 1}`;
    zip.file(`OEBPS/${id}.xhtml`, page(c.title, c.body));
    manifest.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
    nav.push(`<li><a href="${id}.xhtml">${esc(c.title)}</a></li>`);
  });
  zip.file('OEBPS/nav.xhtml', page('Contents', `<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol>${nav.join('')}</ol></nav>`));
  manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  const coverIdx = b.cover ? Array.from(b.images.keys()).indexOf(b.cover) : -1;
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">${esc(b.id)}</dc:identifier><dc:title>${esc(b.title)}</dc:title><dc:creator>${esc(b.author)}</dc:creator><dc:language>${esc(b.lang)}</dc:language>${b.description ? `<dc:description>${esc(b.description)}</dc:description>` : ''}${b.source ? `<dc:source>${esc(b.source)}</dc:source>` : ''}${coverIdx >= 0 ? `<meta name="cover" content="i${coverIdx}"/>` : ''}</metadata><manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}
