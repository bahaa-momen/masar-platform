/**
 * D-30: PDF.js 6.2.108, loaded lazily from this site's own files (assets/pdfjs/) the first
 * time the student opens a PDF. Never from a CDN; not part of app.js. The document is passed
 * as bytes read locally, so PDF.js never fetches the student's file from anywhere.
 */
export interface PdfTextLayer { render(): Promise<unknown>; cancel(): void }
export interface PdfViewport { width: number; height: number; scale: number; transform: number[] }
export interface PdfPage {
  getViewport(o: { scale: number; rotation?: number }): PdfViewport;
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] | null }): { promise: Promise<void>; cancel(): void };
  streamTextContent(): unknown;
  getAnnotations(): Promise<Array<{ subtype: string; url?: string; rect: number[] }>>;
  cleanup(): void;
}
export interface PdfDocument { numPages: number; getPage(n: number): Promise<PdfPage> }
interface PdfLib {
  version: string;
  GlobalWorkerOptions: { workerSrc: string; workerPort: Worker | null };
  getDocument(src: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void>; onPassword?: unknown };
  TextLayer: new (o: { textContentSource: unknown; container: HTMLElement; viewport: PdfViewport }) => PdfTextLayer;
  PasswordException: new (...a: unknown[]) => Error;
  InvalidPDFException: new (...a: unknown[]) => Error;
}

const base = () => new URL('./pdfjs/', import.meta.url).href;

let loading: Promise<PdfLib> | null = null;
let workerMode: 'module-worker' | 'no-worker' | 'not-loaded' = 'not-loaded';

export const pdfWorkerMode = () => workerMode;

/**
 * Loads the library once per page session and reuses one worker. If the page does not allow
 * workers, PDF.js runs without one (R-05 fallback approved 2026-11-07).
 */
export function loadPdfJs(): Promise<PdfLib> {
  if (!loading) {
    loading = (import(/* @vite-ignore */ `${base()}pdf.min.js`) as Promise<PdfLib>).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${base()}pdf.worker.min.js`;
      try {
        lib.GlobalWorkerOptions.workerPort = new Worker(`${base()}pdf.worker.min.js`, { type: 'module' });
        workerMode = 'module-worker';
      } catch {
        workerMode = 'no-worker';
      }
      return lib;
    }).catch((e: unknown) => { loading = null; throw e; });
  }
  return loading;
}

/** Safe document options: bytes only, no XFA, no scripting, resources from the same origin. */
export function documentOptions(data: Uint8Array): Record<string, unknown> {
  const b = base();
  return {
    data,
    isEvalSupported: false, // kept for clarity; 6.x has no eval path at all
    enableXfa: false,
    enableScripting: false,
    cMapUrl: `${b}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${b}standard_fonts/`,
    wasmUrl: `${b}wasm/`,
    iccUrl: `${b}iccs/`,
    disableAutoFetch: true,
    stopAtErrors: false,
    verbosity: 0, // errors only: PDF.js warnings never reach the console (P-6)
  };
}
