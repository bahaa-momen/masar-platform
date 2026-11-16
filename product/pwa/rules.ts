/**
 * Phase 11A — pure rules of the installable app (no browser objects here: unit-tested in
 * tests/product/unit-pwa.mjs).
 */
export type InstallWay =
  | 'installed' // already running as an installed app
  | 'prompt' // the browser offered its own install dialog (Chrome, Edge, Android)
  | 'ios' // iPhone / iPad in Safari: by hand from the Share menu
  | 'iosOther' // iPhone / iPad in another browser: must be opened in Safari first
  | 'manual'; // anything else: the browser's own menu, when it has one

export interface InstallFacts {
  userAgent: string;
  /** iPadOS reports itself as a Mac with a touch screen. */
  maxTouchPoints: number;
  standalone: boolean;
  hasPrompt: boolean;
}

export const isIos = (f: Pick<InstallFacts, 'userAgent' | 'maxTouchPoints'>): boolean =>
  /iPhone|iPad|iPod/.test(f.userAgent) || (/Macintosh/.test(f.userAgent) && f.maxTouchPoints > 1);

/** In-app browsers and other iOS browsers cannot add to the home screen the way Safari does. */
const isIosSafari = (ua: string): boolean => /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|FBAN|FBAV|Instagram|Line\//.test(ua);

export function installWay(f: InstallFacts): InstallWay {
  if (f.standalone) return 'installed';
  if (f.hasPrompt) return 'prompt';
  if (isIos(f)) return isIosSafari(f.userAgent) ? 'ios' : 'iosOther';
  return 'manual';
}

/** Interface files the page has loaded that the worker should keep (same origin, build files only). */
export function keepList(resourceUrls: readonly string[], origin: string): string[] {
  const out = new Set<string>(['/']);
  for (const raw of resourceUrls) {
    let u: URL;
    try { u = new URL(raw, origin); } catch { continue; }
    if (u.origin !== origin) continue;
    if (u.pathname.startsWith('/_next/static/') || u.pathname.startsWith('/icons/') || u.pathname === '/manifest.webmanifest') out.add(u.pathname + u.search);
  }
  return [...out].slice(0, 300);
}
