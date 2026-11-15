import { bounded, docxText, extractorOf, plainText, pptxText, TEXT_LIMITS, type TextResult } from './text';

/**
 * Phase 9A (Q-69 a) — reads the text of one of the student's files IN HER BROWSER. PDF: PDF.js
 * 6.2.108 (D-30), loaded lazily from this site's own /pdfjs/ (copied there by
 * scripts/copy-pdfjs.mjs at build time — never a CDN); the bytes are passed directly, so PDF.js
 * fetches nothing of hers. Word / PowerPoint / plain text: text.ts. Returns null when the kind is
 * not read at all (images, audio, video, old Office formats, spreadsheets).
 */

interface TextItem { str?: string; hasEOL?: boolean }
interface PdfPage { getTextContent(o?: Record<string, unknown>): Promise<{ items: TextItem[] }>; cleanup(): void }
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> }
interface PdfLib { GlobalWorkerOptions: { workerSrc: string }; getDocument(src: Record<string, unknown>): { promise: Promise<PdfDoc>; destroy(): Promise<void> } }

let lib: Promise<PdfLib> | null = null;
const base = () => new URL('/pdfjs/', window.location.origin).href;

function loadPdf(): Promise<PdfLib> {
  if (!lib) {
    const url = `${base()}pdf.min.js`;
    lib = (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<PdfLib>).then((m) => {
      m.GlobalWorkerOptions.workerSrc = `${base()}pdf.worker.min.js`;
      return m;
    }).catch((e: unknown) => { lib = null; throw e; });
  }
  return lib;
}

async function pdfText(bytes: Uint8Array, signal?: AbortSignal): Promise<TextResult> {
  const pdfjs = await loadPdf();
  const b = base();
  const task = pdfjs.getDocument({
    data: bytes, isEvalSupported: false, enableXfa: false, enableScripting: false,
    cMapUrl: `${b}cmaps/`, cMapPacked: true, standardFontDataUrl: `${b}standard_fonts/`, wasmUrl: `${b}wasm/`, iccUrl: `${b}iccs/`,
    disableAutoFetch: true, stopAtErrors: false, verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    let total = 0;
    const n = Math.min(doc.numPages, TEXT_LIMITS.pages);
    for (let i = 1; i <= n; i++) {
      if (signal?.aborted) throw new Error('aborted');
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let s = '';
      for (const it of content.items) { if (typeof it.str === 'string') s += it.str; if (it.hasEOL) s += '\n'; }
      page.cleanup();
      pages.push(s);
      total += s.length;
      if (total > TEXT_LIMITS.totalChars) break;
    }
    return bounded('pdf', pages, doc.numPages);
  } finally {
    await task.destroy().catch(() => {});
  }
}

/** The text of a file, or null when this kind is not read. Never throws: a reading error is status 'failed'. */
export async function extractText(body: Blob, mime: string, signal?: AbortSignal): Promise<TextResult | null> {
  const ex = extractorOf(mime);
  if (!ex) return null;
  try {
    const bytes = new Uint8Array(await body.arrayBuffer());
    if (ex === 'pdf') return await pdfText(bytes, signal);
    if (ex === 'docx') return await docxText(bytes);
    if (ex === 'pptx') return await pptxText(bytes);
    return plainText(bytes);
  } catch (e) {
    if (e instanceof Error && e.message === 'aborted') throw e;
    return { status: 'failed', extractor: ex, pages: [], pageCount: 0, truncated: false };
  }
}
