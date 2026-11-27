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
const KNOWN = ['ai:free', 'ai:month', 'ai:day', 'ai:budget', 'ai:consent', 'ai:readonly', 'ai:off', 'ai:plan', 'invalid:noText', 'invalid:tooLong', 'not_found',
  'provider', 'provider_timeout', 'provider_format', 'not_configured', 'unreachable', 'pickFile', 'pickLecture', 'pages'];
export const draftError = (code: string): string => (KNOWN.includes(code) ? code.replace(':', '_') : 'other');

/** Phase 9D — the text key of a conversation error (the function's codes, and the page's own). */
const CHAT_KNOWN = ['ai:free', 'ai:month', 'ai:day', 'ai:budget', 'ai:consent', 'ai:readonly', 'ai:off', 'ai:plan', 'invalid:noText', 'invalid:tooLong', 'invalid:request', 'not_found',
  'provider', 'provider_timeout', 'not_configured', 'unreachable', 'pages', 'tooLong', 'loadList', 'loadMessages'];
export const chatError = (code: string): string => (CHAT_KNOWN.includes(code) ? code.replace(':', '_') : 'other');
