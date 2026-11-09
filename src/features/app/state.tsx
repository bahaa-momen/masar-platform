import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { GradingScheme } from '../../services/data/types';
import type { DataVariant } from '../../services/data/types';

/**
 * Session-only preview state of the student app (D-23: lost on reload, never stored).
 * Week start lives here because the shared LocaleSettings type only allows 0 | 6,
 * and the plan needs Saturday, Sunday and Monday.
 */
export type WeekStart = 6 | 0 | 1;
export type WidgetId = 'welcome' | 'today' | 'tasks' | 'exams' | 'week' | 'progress' | 'gpa' | 'files' | 'warnings';
/** D-22 default order (plan §3.4). */
export const WIDGETS: WidgetId[] = ['welcome', 'today', 'tasks', 'exams', 'week', 'progress', 'gpa', 'files', 'warnings'];
export interface WidgetSlot { id: WidgetId; visible: boolean }
export const DEFAULT_LAYOUT: WidgetSlot[] = WIDGETS.map((id) => ({ id, visible: true }));
export interface StudentPrefs {
  weekStart: WeekStart;
  scheme: GradingScheme;
  variant: DataVariant;
  delayMs: number;
  fail: boolean;
  /** Dashboard layout (D-23: session only). */
  layout: WidgetSlot[];
  /** Student's own motivation line (session only); null = the sample line. */
  motivation: string | null;
}
export const DEFAULT_PREFS: StudentPrefs = { weekStart: 6, scheme: 'gpa4', variant: 'full', delayMs: 250, fail: false, layout: DEFAULT_LAYOUT, motivation: null };

interface PrefsValue { prefs: StudentPrefs; setPrefs: (p: Partial<StudentPrefs>) => void }
const PrefsContext = createContext<PrefsValue | null>(null);

export function StudentPrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, set] = useState<StudentPrefs>(DEFAULT_PREFS);
  const value = useMemo<PrefsValue>(() => ({ prefs, setPrefs: (p) => set((s) => ({ ...s, ...p })) }), [prefs]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function useStudentPrefs(): PrefsValue {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error('useStudentPrefs must be used inside <StudentPrefsProvider>');
  return ctx;
}
