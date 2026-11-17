import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { brand, type AccentId } from '../config/brand';
import { defaultLocale, directionOf, type LocaleSettings } from '../config/locale';
import type { FormatOptions } from '../lib/format';

export type Dict = Record<string, unknown>;

/**
 * Where the texts come from (Q-1 a, Phase 3A). The Phase 1 preview passes `bundledStore`
 * (both full dictionaries, synchronous, never changes), so it renders exactly as approved.
 * The real product passes a store that loads only the active language, and the student and
 * admin texts only when those areas open (product/i18n/store.ts).
 */
export interface DictionaryStore {
  /** The merged dictionary of `lang` when every wanted part is loaded, else undefined. */
  get(lang: string): Dict | undefined;
  /** Loads what `lang` needs; rejects on a network failure. */
  ensure(lang: string): Promise<void>;
  subscribe(listener: () => void): () => void;
  version(): number;
  /** Called for a key found in no dictionary (the product reports it as an error). */
  onMissing?(key: string): void;
}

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
export function AppProvider({ children, initial, aliases, store, brandNames }: { children: ReactNode; initial?: Partial<AppSettings>; aliases?: Record<string, string>; store: DictionaryStore; /** The product passes its own name (W-3); the preview keeps the config name. */ brandNames?: { ar: string; en: string } }) {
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

  // The language shown is the requested one once its texts are loaded; until then the previous one stays
  // (no flash of raw keys). With the bundled store both are always loaded, so shown === requested.
  const version = useSyncExternalStore(store.subscribe, store.version, store.version);
  const shownRef = useRef<AppSettings['language']>(settings.language);
  if (store.get(settings.language)) shownRef.current = settings.language;
  const shown = shownRef.current;
  useEffect(() => {
    if (store.get(settings.language)) return;
    const wanted = settings.language;
    store.ensure(wanted).catch(() => setSettings((s) => (s.language === wanted ? { ...s, language: shownRef.current } : s)));
  }, [store, settings.language, version]);

  const resolvedTheme: 'light' | 'dark' = settings.themeMode === 'auto' ? (systemDark ? 'dark' : 'light') : settings.themeMode;
  const dir = directionOf(shown);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = shown;
    root.dir = dir;
    root.dataset.mode = resolvedTheme;
    root.dataset.accent = settings.accent;
  }, [shown, settings.accent, dir, resolvedTheme]);

  const t = useCallback((requested: string, vars?: Record<string, string | number>) => {
    const key = aliases?.[requested] ?? requested;
    const shownDict = store.get(shown);
    const arDict = store.get('ar');
    const raw = (shownDict && lookup(shownDict, key)) ?? (arDict && lookup(arDict, key));
    if (raw === undefined) {
      if (store.onMissing) store.onMissing(key);
      else console.warn(`[i18n] missing key: ${key}`);
      return key;
    }
    return vars ? raw.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : raw;
    // `version` changes when a new part of the texts arrives: t must change with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, aliases, store, version]);

  const update = useCallback((patch: Partial<AppSettings>) => setSettings((s) => ({ ...s, ...patch })), []);

  const value = useMemo<AppContextValue>(() => ({
    settings,
    update,
    t,
    dir,
    resolvedTheme,
    brandName: settings.brandNameOverride?.trim() || (brandNames ?? brand.name)[shown],
    fmt: { lang: shown, numerals: settings.numerals, calendar: settings.calendar, timeZone: settings.timeZone },
  }), [settings, update, t, dir, resolvedTheme, shown, brandNames]);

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
