/**
 * 13N-B — keeps only the pages she chose of a PDF, so the model reads them as they are (text, pictures,
 * diagrams, equations). The PDF library is passed in (index.ts gives pdf-lib from npm in the Edge
 * runtime; the unit tests give the same library from Node), so this file has no import of its own.
 */
export interface PdfLib {
  PDFDocument: {
    load(bytes: Uint8Array, o?: { ignoreEncryption?: boolean; updateMetadata?: boolean }): Promise<PdfDoc>;
    create(): Promise<PdfDoc>;
  };
}
interface PdfDoc {
  getPageCount(): number;
  copyPages(src: PdfDoc, idx: number[]): Promise<unknown[]>;
  addPage(p: unknown): unknown;
  save(o?: { useObjectStreams?: boolean }): Promise<Uint8Array>;
}

/**
 * The pages [from, to] (1-based, inclusive; clamped to the file) as a new PDF, and the file's page count.
 * The whole file is returned untouched when every page is kept. Null when the file cannot be read
 * (damaged, or encrypted in a way the library refuses) — the caller then falls back to the text.
 */
export async function slicePdf(lib: PdfLib, bytes: Uint8Array, from: number, to: number): Promise<{ data: Uint8Array; total: number; from: number; to: number } | null> {
  let src: PdfDoc;
  try { src = await lib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }); } catch { return null; }
  const total = src.getPageCount();
  if (total < 1) return null;
  const a = Math.min(Math.max(1, from), total);
  const z = Math.min(Math.max(a, to), total);
  if (a === 1 && z === total) return { data: bytes, total, from: a, to: z };
  try {
    const out = await lib.PDFDocument.create();
    const pages = await out.copyPages(src, Array.from({ length: z - a + 1 }, (_, i) => a - 1 + i));
    for (const p of pages) out.addPage(p);
    return { data: await out.save({ useObjectStreams: true }), total, from: a, to: z };
  } catch { return null; }
}
