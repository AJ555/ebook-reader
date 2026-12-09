// Comic book archives: CBZ (zip) and CBR (rar) of page images.
import JSZip from 'jszip';

export interface ComicBook {
  pages: string[]; // archive entry names, in reading order
  load(i: number): Promise<Blob>;
  dispose(): void;
}

const IMG = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' };
const mimeOf = (name: string) => MIME[name.split('.').pop()!.toLowerCase()] ?? 'image/jpeg';
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const isPage = (name: string) => IMG.test(name) && !/(^|\/)(__MACOSX|\.)/.test(name);

export async function openCbz(data: Blob | ArrayBuffer): Promise<ComicBook> {
  const zip = await JSZip.loadAsync(data);
  const pages = Object.keys(zip.files).filter((n) => !zip.files[n].dir && isPage(n)).sort(collator.compare);
  if (!pages.length) throw new Error('This archive has no page images.');
  return {
    pages,
    load: async (i) => new Blob([await zip.file(pages[i])!.async('arraybuffer')], { type: mimeOf(pages[i]) }),
    dispose: () => undefined,
  };
}

export async function openCbr(data: Blob | ArrayBuffer): Promise<ComicBook> {
  const [{ createExtractorFromData }, wasmUrl] = await Promise.all([import('node-unrar-js'), import('node-unrar-js/esm/js/unrar.wasm?url').then((m) => m.default)]);
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  // Extract everything once: rar archives are not random-access, and comics are a few dozen pages.
  const ex = await createExtractorFromData({ wasmBinary, data: buf });
  const out = new Map<string, Uint8Array>();
  for (const f of ex.extract({ files: (h) => !h.flags.directory && isPage(h.name) }).files) {
    if (f.extraction) out.set(f.fileHeader.name, f.extraction);
  }
  const pages = [...out.keys()].sort(collator.compare);
  if (!pages.length) throw new Error('This archive has no page images.');
  return {
    pages,
    load: async (i) => new Blob([out.get(pages[i])! as BlobPart], { type: mimeOf(pages[i]) }),
    dispose: () => out.clear(),
  };
}

export async function openComic(blob: Blob, format: 'cbz' | 'cbr') {
  return format === 'cbr' ? openCbr(blob) : openCbz(blob);
}

/** A small cover image (data URL) from the first page. */
export async function comicCover(book: ComicBook, width = 320): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(await book.load(0));
    const c = document.createElement('canvas');
    c.width = width;
    c.height = Math.round((bmp.height / bmp.width) * width);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } catch {
    return undefined;
  }
}
