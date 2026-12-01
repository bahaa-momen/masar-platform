/**
 * Phase 13E (Q-140 a) — the client error log. When the app hits an unexpected error in the browser, one
 * short line goes to log_client_error(): the area, the page (hash route, ids cut), the error message
 * (emails, long numbers and links cut, 300 characters at most) and the app version. Never a stack, never
 * page content, never something the student typed. At most 10 lines per page load, each message once.
 * The database also limits each account to 30 lines an hour and keeps lines 30 days.
 */
export const APP_VERSION = '0.78.0-14b-admin';

export type ErrorArea = 'public' | 'student' | 'admin' | 'auth' | 'other';

export function areaOf(hash: string): ErrorArea {
  const h = hash.replace(/^#/, '').split(/[/?]/)[0] ?? '';
  if (h === 'app' || h === 'my-data' || h === 'support') return 'student';
  if (h === 'admin') return 'admin';
  if (['account', 'signin', 'signup', 'login', 'register', 'reset-password', 'auth', 'forgot', 'verify'].includes(h)) return 'auth';
  return 'public';
}

/** The route only: no query, ids (long hex or digit runs) cut, safe characters only. */
export function pageOf(hash: string): string {
  const route = hash.replace(/^#/, '').split('?')[0] ?? '';
  const clean = ('/' + route).toLowerCase()
    .replace(/\/[0-9a-f-]{8,}/g, '/_id')
    .replace(/\/\d+/g, '/_n')
    .replace(/[^a-z0-9/_-]/g, '');
  return clean.slice(0, 80);
}

/** The message without anything that could name a person or carry data. */
export function scrubMessage(name: string | undefined, message: string | undefined): string {
  const raw = `${name && name !== 'Error' ? `${name}: ` : ''}${message ?? ''}`.replace(/\s+/g, ' ').trim();
  return raw
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '<email>')
    .replace(/https?:\/\/\S+/g, '<link>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\d{5,}/g, '<n>')
    .slice(0, 300) || '?';
}

/** Noise that is not ours: browser extensions, cross-origin scripts, the harmless ResizeObserver note. */
export function ignorable(message: string, filename?: string, origin?: string): boolean {
  if (!message || message === 'Script error.' || message === 'Script error') return true;
  if (/ResizeObserver loop/i.test(message)) return true;
  if (/^AbortError|The user aborted a request|Load failed|Failed to fetch|NetworkError/i.test(message)) return true;
  if (filename && /^(chrome|moz|safari)-extension:/.test(filename)) return true;
  if (filename && origin && /^https?:/.test(filename) && !filename.startsWith(origin)) return true;
  return false;
}

export type ErrorLine = { p_area: ErrorArea; p_page: string; p_message: string; p_version: string };

/** Builds the reporter (testable without a browser): send() is called at most `max` times, each message once. */
export function makeReporter(send: (line: ErrorLine) => void, max = 10) {
  const seen = new Set<string>();
  return (hash: string, name: string | undefined, message: string | undefined, filename?: string, origin?: string): boolean => {
    if (ignorable(String(message ?? ''), filename, origin)) return false;
    const msg = scrubMessage(name, message);
    if (seen.has(msg) || seen.size >= max) return false;
    seen.add(msg);
    try { send({ p_area: areaOf(hash), p_page: pageOf(hash), p_message: msg, p_version: APP_VERSION }); } catch { /* the log never breaks the app */ }
    return true;
  };
}

type Rpc = { rpc: (fn: string, args: ErrorLine) => PromiseLike<unknown> };
let installed = false;

/** Listens for uncaught errors and rejected promises once per page load. */
export function installErrorLog(client: () => Rpc): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const report = makeReporter((line) => { void Promise.resolve(client().rpc('log_client_error', line)).then(() => undefined, () => undefined); });
  window.addEventListener('error', (e) => {
    const err = e.error as Error | undefined;
    report(window.location.hash, err?.name, err?.message ?? e.message, e.filename, window.location.origin);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as unknown;
    const err = r instanceof Error ? r : undefined;
    report(window.location.hash, err?.name, err ? err.message : typeof r === 'string' ? r : undefined);
  });
}
