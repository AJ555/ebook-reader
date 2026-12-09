// Helpers for mapping between DOM ranges and plain-text character offsets.

/** Number of characters in text nodes that precede `target` (not inside it). */
function startOf(root: Node, target: Node): number {
  let off = 0;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) {
    if (n === target || target.contains(n)) return off;
    if (target.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) return off;
    off += n.nodeValue!.length;
  }
  return off;
}

export function textOffset(root: Node, node: Node, offset: number): number {
  if (node.nodeType === Node.TEXT_NODE) return startOf(root, node) + offset;
  const child = node.childNodes[offset];
  if (child) return startOf(root, child);
  return startOf(root, node) + (node.textContent?.length ?? 0);
}

/** Find the text node + local offset for a character offset. */
export function locate(root: Node, offset: number, preferNext = true): { node: Text; offset: number } | null {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  let off = 0;
  let last: Text | null = null;
  while ((n = w.nextNode())) {
    const len = n.nodeValue!.length;
    if (offset < off + len || (!preferNext && offset === off + len)) return { node: n as Text, offset: offset - off };
    off += len;
    last = n as Text;
  }
  return last ? { node: last, offset: last.length } : null;
}

export function rangeFor(root: Node, start: number, end: number): Range | null {
  const a = locate(root, start, true);
  const b = locate(root, end, false);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

/** Wrap [start, end) in inline <mark> elements without changing the text. */
export function wrapOffsets(root: Node, start: number, end: number, make: () => HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (end <= start) return out;
  const nodes: { node: Text; s: number; e: number }[] = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  let off = 0;
  while ((n = w.nextNode())) {
    const len = n.nodeValue!.length;
    const s = Math.max(start, off);
    const e = Math.min(end, off + len);
    if (s < e) nodes.push({ node: n as Text, s: s - off, e: e - off });
    off += len;
    if (off >= end) break;
  }
  for (const { node, s, e } of nodes) {
    if (!node.nodeValue!.slice(s, e).trim() && nodes.length > 1) continue; // skip whitespace between blocks
    const parentTag = node.parentElement?.tagName;
    if (parentTag && /^(TABLE|TBODY|THEAD|TR|UL|OL|DL)$/.test(parentTag)) continue;
    let target = node;
    if (s > 0) target = target.splitText(s);
    if (e - s < target.length) target.splitText(e - s);
    const m = make();
    target.parentNode!.insertBefore(m, target);
    m.appendChild(target);
    out.push(m);
  }
  return out;
}

export function unwrap(el: Element) {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
  parent.normalize();
}

/** Sentence surrounding an offset, for vocabulary context. */
export function sentenceAround(text: string, start: number, end: number) {
  let s = start;
  while (s > 0 && !/[.!?\n]/.test(text[s - 1]) && start - s < 300) s--;
  let e = end;
  while (e < text.length && !/[.!?\n]/.test(text[e]) && e - end < 300) e++;
  return text.slice(s, Math.min(text.length, e + 1)).replace(/\s+/g, ' ').trim();
}
