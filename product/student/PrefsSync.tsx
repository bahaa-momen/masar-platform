import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp, type AppSettings } from '../../src/i18n/I18nProvider';
import { useAuth } from '../../src/services/auth';
import { accents, type AccentId } from '../../src/config/brand';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * Phase 2 (P2-2): the student's display preferences are saved to public.student_preferences
 * (RLS: the student alone; no staff policy). Loaded on sign-in, saved after each change.
 * Preferences are account settings, not academic content: writable in every subscription state (D-04).
 */
export type WeekStart = 6 | 0 | 1;
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface Row {
  language: 'ar' | 'en';
  numerals: 'latn' | 'arab';
  calendar: 'gregory' | 'islamic-umalqura';
  show_secondary_calendar: boolean;
  time_zone: 'Asia/Hebron' | 'Asia/Gaza' | 'Asia/Amman';
  week_starts_on: WeekStart;
  theme_mode: 'auto' | 'light' | 'dark';
  accent: AccentId;
}

const ZONES = ['Asia/Hebron', 'Asia/Gaza', 'Asia/Amman'] as const;

interface PrefsValue {
  loaded: boolean;
  saveState: SaveState;
  weekStart: WeekStart;
  setWeekStart: (w: WeekStart) => void;
  retry: () => void;
}
const Ctx = createContext<PrefsValue | null>(null);

function rowFrom(s: AppSettings, weekStart: WeekStart): Row {
  return {
    language: s.language,
    numerals: s.numerals,
    calendar: s.calendar,
    show_secondary_calendar: s.showSecondaryCalendar,
    time_zone: (ZONES as readonly string[]).includes(s.timeZone) ? (s.timeZone as Row['time_zone']) : 'Asia/Hebron',
    week_starts_on: weekStart,
    theme_mode: s.themeMode,
    accent: accents.includes(s.accent) ? s.accent : 'emerald',
  };
}

export function PrefsSyncProvider({ children }: { children: ReactNode }) {
  const { settings, update } = useApp();
  const { session } = useAuth();
  const { client } = useProductAuth();
  const uid = session?.user.id ?? null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [weekStart, setWeekStartState] = useState<WeekStart>(6);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const lastSaved = useRef<string>('');
  const [attempt, setAttempt] = useState(0);

  // Load once per signed-in user.
  useEffect(() => {
    if (!uid) { setLoadedFor(null); return undefined; }
    let alive = true;
    void client.from('student_preferences').select('*').eq('user_id', uid).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error || !data) { setLoadedFor(uid); setSaveState(error ? 'error' : 'idle'); return; }
      const r = data as Row;
      const ws = (r.week_starts_on === 0 || r.week_starts_on === 1 ? r.week_starts_on : 6) as WeekStart;
      update({
        language: r.language, numerals: r.numerals, calendar: r.calendar, showSecondaryCalendar: r.show_secondary_calendar,
        timeZone: r.time_zone, weekStartsOn: ws === 0 ? 0 : 6, themeMode: r.theme_mode, accent: r.accent,
      });
      setWeekStartState(ws);
      const saved: Row = { language: r.language, numerals: r.numerals, calendar: r.calendar, show_secondary_calendar: r.show_secondary_calendar,
        time_zone: r.time_zone, week_starts_on: ws, theme_mode: r.theme_mode, accent: r.accent };
      lastSaved.current = JSON.stringify(saved);
      setLoadedFor(uid);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, client, attempt]);

  const loaded = uid !== null && loadedFor === uid;
  const row = useMemo(() => rowFrom(settings, weekStart), [settings, weekStart]);
  const json = JSON.stringify(row);

  // Save after a change (short debounce so a quick series of clicks is one write).
  useEffect(() => {
    if (!loaded || !uid || json === lastSaved.current) return undefined;
    const timer = window.setTimeout(() => {
      setSaveState('saving');
      void client.from('student_preferences').update({ ...row, updated_at: new Date().toISOString() }).eq('user_id', uid).then(({ error }) => {
        if (error) { setSaveState('error'); return; }
        lastSaved.current = json;
        setSaveState('saved');
      });
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json, loaded, uid, client, attempt]);

  const setWeekStart = useCallback((w: WeekStart) => {
    setWeekStartState(w);
    update({ weekStartsOn: w === 0 ? 0 : 6 });
  }, [update]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const value = useMemo<PrefsValue>(() => ({ loaded, saveState, weekStart, setWeekStart, retry }), [loaded, saveState, weekStart, setWeekStart, retry]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePrefsSync(): PrefsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePrefsSync outside PrefsSyncProvider');
  return v;
}
