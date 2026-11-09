/**
 * D-28 local files — the ONLY place that creates or revokes temporary blob: URLs.
 * A file chosen by the student stays on the device: it is read by the browser, shown,
 * and forgotten when the viewer closes. Nothing is uploaded, stored or sent.
 */
declare global {
  // Test-only counters (active when the test build sets __ACADEMIC_TEST__).
  var __blobLive: number | undefined;
  var __blobPeak: number | undefined;
  var __blobCreated: number | undefined;
}

export type LocalKind = 'video' | 'image' | 'pdf' | 'subtitle' | 'unsupported';

const VIDEO_EXT = ['mp4', 'm4v', 'webm', 'mov', 'ogv'];
const VIDEO_NEVER = ['mkv', 'avi', 'wmv', 'flv'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff'];

export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** Kind from the browser's MIME type, with the extension as a fallback (rev. 2 §7.2). */
export function kindOf(file: { name: string; type: string }): LocalKind {
  const ext = extOf(file.name);
  const mime = file.type.toLowerCase();
  if (VIDEO_NEVER.includes(ext) || /x-matroska|x-msvideo|x-ms-wmv|x-flv/.test(mime)) return 'unsupported';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('video/') || VIDEO_EXT.includes(ext)) return 'video';
  if (mime.startsWith('image/') || IMAGE_EXT.includes(ext)) return 'image';
  if (ext === 'vtt' || mime === 'text/vtt') return 'subtitle';
  return 'unsupported';
}

/** "accept" list for the file input: every supported type (the browser may still allow "all files"). */
export const ACCEPT = ['application/pdf', '.pdf', 'video/*', ...VIDEO_EXT.map((e) => `.${e}`), 'image/*', ...IMAGE_EXT.map((e) => `.${e}`)].join(',');

/**
 * A-4: provisional test values only — NOT final limits. Final warn/refuse limits per type
 * come from the measurement protocol (plan §6.2) and need the owner's approval.
 */
export const PROVISIONAL_LIMITS = {
  image: { warnBytes: 50e6, refuseBytes: null as number | null },
  pdf: { warnBytes: 100e6, refuseBytes: 500e6 as number | null },
  video: { warnBytes: null as number | null, refuseBytes: null as number | null },
};

/** Provisional maxCanvasPixels (A-4, plan §5.5): tuned by measurement, not final. */
export function provisionalMaxCanvasPixels(): { value: number; profile: 'desktop' | 'constrained' } {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  const low = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  return ios || low ? { value: 5_242_880, profile: 'constrained' } : { value: 16_777_216, profile: 'desktop' };
}

/** Holds at most one main URL (+ one subtitle URL) and revokes them on every exit path. */
export class LocalFileSession {
  private urls = new Set<string>();

  open(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.urls.add(url);
    if (globalThis.__ACADEMIC_TEST__) {
      globalThis.__blobLive = (globalThis.__blobLive ?? 0) + 1;
      globalThis.__blobCreated = (globalThis.__blobCreated ?? 0) + 1;
      globalThis.__blobPeak = Math.max(globalThis.__blobPeak ?? 0, globalThis.__blobLive);
    }
    return url;
  }

  revoke(url: string | null | undefined): void {
    if (!url || !this.urls.has(url)) return;
    URL.revokeObjectURL(url);
    this.urls.delete(url);
    if (globalThis.__ACADEMIC_TEST__) globalThis.__blobLive = (globalThis.__blobLive ?? 1) - 1;
  }

  revokeAll(): void { for (const u of [...this.urls]) this.revoke(u); }

  get live(): number { return this.urls.size; }
}

/** Distinguishes "unsupported format" from "the file is no longer available" (rev. 2 §7.6). */
export async function stillReadable(file: Blob): Promise<boolean> {
  try { await file.slice(0, 1).arrayBuffer(); return true; } catch { return false; }
}

/**
 * R-05 environment check (shown in the preview tools): can this page show blob: images
 * and start a worker? Uses a 1×1 PNG built in memory; nothing leaves the page.
 */
export async function environmentCheck(): Promise<{ blobImage: boolean; worker: boolean }> {
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const s = new LocalFileSession();
  const blobImage = await new Promise<boolean>((resolve) => {
    const url = s.open(new Blob([png], { type: 'image/png' }));
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
  const worker = await new Promise<boolean>((resolve) => {
    try {
      const url = s.open(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
      const w = new Worker(url);
      const done = (v: boolean) => { w.terminate(); resolve(v); };
      w.onmessage = () => done(true);
      w.onerror = () => done(false);
      setTimeout(() => done(false), 3000);
    } catch { resolve(false); }
  });
  s.revokeAll();
  return { blobImage, worker };
}
