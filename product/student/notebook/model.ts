import type { NotebookPage } from '../courses/api';

/**
 * Batch 3 pure rules of the notebook (unit-tested by tests/product/unit-notebook.mjs): a picture is a
 * line of its own, ![name](file:<id>); the body is cut into Markdown pieces and pictures; the search
 * finds every word in the title or the body (Arabic letters compared without their small marks).
 */
export const IMAGE_LINE = (name: string, fileId: string): string => `![${name}](file:${fileId})`;
const IMG = /^\s*!\[([^\]]*)\]\(file:([0-9a-f-]{36})\)\s*$/i;

export type Piece = { k: 'md'; text: string } | { k: 'img'; fileId: string; alt: string };
export function pieces(body: string): Piece[] {
  const out: Piece[] = [];
  let buf: string[] = [];
  const flush = () => { if (buf.join('\n').trim()) out.push({ k: 'md', text: buf.join('\n') }); buf = []; };
  for (const line of body.split('\n')) {
    const m = IMG.exec(line);
    if (m) { flush(); out.push({ k: 'img', fileId: m[2].toLowerCase(), alt: m[1].trim() }); } else buf.push(line);
  }
  flush();
  return out;
}

/** Arabic text folded for search: no tashkeel or tatweel; the hamza forms of alef as a plain alef, taa marbuta as haa, alef maqsura as yaa; lower case. */
export function fold(s: string): string {
  return s.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A').toLowerCase();
}
export function searchPages(pages: NotebookPage[], q: string): NotebookPage[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return pages;
  return pages.filter((p) => { const hay = fold(`${p.title}\n${p.body}`); return words.every((w) => hay.includes(w)); });
}

/** A toolbar snippet put at the cursor (or around the selection when `wrap`); the new text and where the cursor goes. */
export function insertAt(text: string, start: number, end: number, snippet: string, wrap = false): { text: string; caret: number } {
  const a = Math.max(0, Math.min(start, text.length)); const b = Math.max(a, Math.min(end, text.length));
  if (wrap) {
    const inner = text.slice(a, b);
    return { text: text.slice(0, a) + snippet + inner + snippet + text.slice(b), caret: a + snippet.length + inner.length + (inner ? snippet.length : 0) };
  }
  return { text: text.slice(0, a) + snippet + text.slice(b), caret: a + snippet.length };
}
