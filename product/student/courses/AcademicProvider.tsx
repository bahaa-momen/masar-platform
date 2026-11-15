import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useToast } from '../../../src/components/ui';
import { useAccess } from '../../../src/features/app/common';
import { AcademicError, loadAcademic, toAcademicError, type AcademicData } from './api';
import { todayIn } from './model';

/**
 * Phase 3A: the student's semesters, courses and specializations, loaded once for the courses
 * section and reloaded after every change, so the screens always show what the database holds.
 */
type LoadState = { status: 'loading' } | { status: 'error'; error: AcademicError } | { status: 'ready'; data: AcademicData };

interface AcademicApi {
  state: LoadState;
  reload: () => Promise<void>;
  /**
   * Runs one change: shows the success toast, or the explained error (never a silent failure),
   * then reloads. Returns the error code (null on success) so a form can stay open on failure.
   */
  act: (run: () => Promise<unknown>, success: string) => Promise<AcademicError['code'] | null>;
  /** Text for an error code. */
  errorText: (code: AcademicError['code']) => string;
  /** Why writing is unavailable (D-04 read-only), or undefined when the student may write. */
  writeReason: string | undefined;
  today: string;
}

const Ctx = createContext<AcademicApi | null>(null);

/** Phase 8B: the event that tells an open page its records changed elsewhere (quick add). */
export const ACADEMIC_CHANGED = 'academic-changed';
export const announceAcademicChange = (): void => { window.dispatchEvent(new Event(ACADEMIC_CHANGED)); };

export function useAcademic(): AcademicApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAcademic outside AcademicProvider');
  return v;
}

export function AcademicProvider({ children }: { children: ReactNode }) {
  const { t, settings } = useApp();
  const toast = useToast();
  const access = useAccess();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const data = await loadAcademic();
      if (n === seq.current) setState({ status: 'ready', data });
    } catch (e) {
      if (n === seq.current) setState((s) => (s.status === 'ready' ? s : { status: 'error', error: toAcademicError(e) }));
      if (n === seq.current) throw e;
    }
  }, []);

  useEffect(() => { void reload().catch(() => {}); }, [reload]);
  // Phase 8B: something was added from outside the page (quick add in the top bar): read again.
  useEffect(() => {
    const on = () => { void reload().catch(() => {}); };
    window.addEventListener(ACADEMIC_CHANGED, on);
    return () => window.removeEventListener(ACADEMIC_CHANGED, on);
  }, [reload]);

  const errorText = useCallback((code: AcademicError['code']) => t(`product.student.courses.errors.${code}`), [t]);

  const act = useCallback(async (run: () => Promise<unknown>, success: string) => {
    try {
      await run();
      toast.show(success, 'success');
      await reload().catch(() => {});
      return null;
    } catch (e) {
      const err = toAcademicError(e);
      toast.show(errorText(err.code), 'error');
      if (err.code === 'notFound' || err.code === 'readOnly') await reload().catch(() => {});
      return err.code;
    }
  }, [toast, reload, errorText]);

  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;
  const today = todayIn(settings.timeZone);
  const value = useMemo<AcademicApi>(() => ({ state, reload, act, errorText, writeReason, today }), [state, reload, act, errorText, writeReason, today]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
