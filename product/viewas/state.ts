/**
 * Phase 12C (Q-127 a, D-05) — "see it as the student sees it". The OWNER ALONE, inside an access window she
 * opened with a written reason (one hour, every read written to the audit log by the database), opens the
 * student's own pages with the student's data, READ ONLY.
 *
 * This module only holds that view in memory while it is open: the window, who the student is, and the rows the
 * database returned for this window. Nothing is written to the browser (no storage, no cookie); leaving the view
 * reloads the page, so nothing of the student's stays in memory either.
 */
import { useSyncExternalStore } from 'react';

export type ViewRow = Record<string, unknown>;
export interface ViewAs {
  windowId: string;
  studentId: string;
  name: string;
  email: string;
  expiresAt: string;
  /** academic table → the student's rows (at most 500 per table, as the database returns them) */
  tables: Record<string, ViewRow[]>;
  /** where to go back to in the dashboard */
  back: string;
}

let current: ViewAs | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const viewAs = (): ViewAs | null => current;
export const viewAsExpired = (v: ViewAs | null, now = Date.now()): boolean => !v || new Date(v.expiresAt).getTime() <= now;

export function startViewAs(v: ViewAs): void {
  current = v;
  emit();
}

/** Leaves the view: back to the dashboard, and a full reload so nothing of the student's stays in memory. */
export function endViewAs(): void {
  const back = current?.back ?? '#admin/students';
  current = null;
  emit();
  if (typeof window !== 'undefined') {
    window.location.hash = back;
    window.location.reload();
  }
}

export function useViewAs(): ViewAs | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, viewAs, () => null);
}
