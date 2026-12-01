import type { AiStatus } from '../courses/api';

/**
 * Phase 9B — which face of the assistant page applies (pure; unit-tested by tests/product/unit-ai.mjs).
 * configured: the provider key is set on the server (true / false), null = the function was unreachable.
 */
export type AssistantState = 'off' | 'readonly' | 'consent' | 'ready';
export function assistantState(st: Pick<AiStatus, 'enabled' | 'canUse' | 'consented'>, configured: boolean | null): AssistantState {
  if (!st.enabled || configured !== true) return 'off';
  if (!st.canUse) return 'readonly';
  return st.consented ? 'ready' : 'consent';
}

/** Phase 9C — the page range typed by the student (empty = from the first / to the last page). */
export function pageRange(from: string, to: string, pages: number): { ok: boolean; from: number | null; to: number | null } {
  const num = (v: string) => (v.trim() === '' ? null : /^\d{1,6}$/.test(v.trim()) ? Number(v.trim()) : NaN);
  const a = num(from); const z = num(to);
  if (Number.isNaN(a) || Number.isNaN(z)) return { ok: false, from: null, to: null };
  const f = a ?? 1; const l = z ?? Math.max(1, pages);
  if (f < 1 || l < f || (pages > 0 && l > pages)) return { ok: false, from: null, to: null };
  return { ok: true, from: f, to: l };
}

/** Phase 9C — the text key of a generation error (the function's codes, and the form's own). */
const KNOWN = ['ai:coins', 'ai:small', 'ai:free', 'ai:month', 'ai:day', 'ai:budget', 'ai:consent', 'ai:readonly', 'ai:off', 'ai:plan', 'invalid:noText', 'invalid:tooLong', 'not_found',
  'provider', 'provider_timeout', 'provider_format', 'not_configured', 'unreachable', 'pickFile', 'pickLecture', 'pages'];
export const draftError = (code: string): string => (KNOWN.includes(code) ? code.replace(':', '_') : 'other');

/** Phase 9D — the text key of a conversation error (the function's codes, and the page's own). */
const CHAT_KNOWN = ['stopped', 'ai:coins', 'ai:small', 'ai:free', 'ai:month', 'ai:day', 'ai:budget', 'ai:consent', 'ai:readonly', 'ai:off', 'ai:plan', 'invalid:noText', 'invalid:tooLong', 'invalid:request', 'not_found',
  'provider', 'provider_timeout', 'not_configured', 'unreachable', 'pages', 'tooLong', 'loadList', 'loadMessages'];
export const chatError = (code: string): string => (CHAT_KNOWN.includes(code) ? code.replace(':', '_') : 'other');

/**
 * 13N-A — an answer as saved: older answers (9D) may be a raw JSON object, sometimes cut off; show its
 * text only (never `{"answer":`, never "\\n" written out, never the META line).
 */
export function cleanStored(body: string): string {
  let t = body;
  const meta = t.indexOf('<<<META>>>');
  if (meta >= 0) t = t.slice(0, meta);
  const m = /^\s*\{\s*"answer"\s*:\s*"/.exec(t);
  if (!m) return t.trim();
  let out = '';
  for (let i = m[0].length; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && i + 1 < t.length) { const nx = t[++i]; out += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx; } else if (ch === '"') break; else out += ch;
  }
  return out.trim();
}

/** 13N-B — the files she can attach: PDFs (read as they are) and files whose text was read (9A), and her pictures. */
export const ATTACH_IMAGES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const ATTACH_IMAGE_MAX = 5 * 1024 * 1024;

/** 13N-D — one answer in the quiz (the option, 1 / 0 for true / false or for "I was right"), and the score. */
export interface QuizAnswer { choice: number; ok: boolean }
export function quizScore(list: Array<QuizAnswer | undefined>): { ok: number; total: number } {
  return { ok: list.filter((a) => a?.ok).length, total: list.length };
}
