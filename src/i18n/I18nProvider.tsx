import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import ar from './ar.json';
import en from './en.json';
import { brand, type AccentId } from '../config/brand';
import { defaultLocale, directionOf, type LocaleSettings } from '../config/locale';
import type { FormatOptions } from '../lib/format';

type Dict = Record<string, unknown>;
const dictionaries: Record<string, Dict> = { ar: ar as Dict, en: en as Dict };

export type ThemeMode = 'auto' | 'light' | 'dark';

export interface AppSettings extends LocaleSettings {
  themeMode: ThemeMode;
  accent: AccentId;
  /** Preview-only override of the provisional brand name. */
  brandNameOverride: string | null;
}

interface AppContextValue {
  settings: AppSettings;
  update: (patch: Partial<AppSettings>) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  dir: 'rtl' | 'ltr';
  resolvedTheme: 'light' | 'dark';
  brandName: string;
  fmt: FormatOptions;
}

const AppContext = createContext<AppContextValue | null>(null);

function lookup(dict: Dict, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Dict)) cur = (cur as Dict)[part];
    else return undefined;
  }
  return typeof cur === 'string' ? cur : undefined;
}

function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** The claude.ai viewer may set data-theme on <html>; honour it in "auto" mode. */
function hostTheme(): 'light' | 'dark' | null {
  const v = document.documentElement.getAttribute('data-theme');
  return v === 'dark' || v === 'light' ? v : null;
}

/**
 * `aliases` (Phase 2): the real product points a few preview-worded keys (e.g. "in this preview…")
 * at product wording. The preview passes none, so its texts are unchanged.
 */
export function AppProvider({ children, initial, aliases }: { children: ReactNode; initial?: Partial<AppSettings>; aliases?: Record<string, string> }) {
  const [settings, setSettings] = useState<AppSettings>({
    ...defaultLocale,
    themeMode: 'auto',
    accent: brand.defaultAccent,
    brandNameOverride: null,
    ...initial,
  });
  const [systemDark, setSystemDark] = useState<boolean>(() => hostTheme() === 'dark' || (!hostTheme() && systemPrefersDark()));

  useEffect(() => {
    const recompute = () => setSystemDark(hostTheme() === 'dark' || (!hostTheme() && systemPrefersDark()));
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    mq?.addEventListener('change', recompute);
    const obs = new MutationObserver(recompute);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mq?.removeEventListener('change', recompute); obs.disconnect(); };
  }, []);

  const resolvedTheme: 'light' | 'dark' = settings.themeMode === 'auto' ? (systemDark ? 'dark' : 'light') : settings.themeMode;
  const dir = directionOf(settings.language);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = settings.language;
    root.dir = dir;
    root.dataset.mode = resolvedTheme;
    root.dataset.accent = settings.accent;
  }, [settings.language, settings.accent, dir, resolvedTheme]);

  const t = useCallback((requested: string, vars?: Record<string, string | number>) => {
    const key = aliases?.[requested] ?? requested;
    const raw = lookup(dictionaries[settings.language], key) ?? lookup(dictionaries.ar, key);
    if (raw === undefined) {
      console.warn(`[i18n] missing key: ${key}`);
      return key;
    }
    return vars ? raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : raw;
  }, [settings.language, aliases]);

  const update = useCallback((patch: Partial<AppSettings>) => setSettings((s) => ({ ...s, ...patch })), []);

  const value = useMemo<AppContextValue>(() => ({
    settings,
    update,
    t,
    dir,
    resolvedTheme,
    brandName: settings.brandNameOverride?.trim() || brand.name[settings.language],
    fmt: { lang: settings.language, numerals: settings.numerals, calendar: settings.calendar, timeZone: settings.timeZone },
  }), [settings, update, t, dir, resolvedTheme]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

export const useT = () => useApp().t;

/** Direction without throwing outside the provider (falls back to <html dir>). */
export function useDirection(): 'rtl' | 'ltr' {
  const ctx = useContext(AppContext);
  if (ctx) return ctx.dir;
  return typeof document !== 'undefined' && document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl';
}
