import ar from './ar.json';
import en from './en.json';
import type { Dict, DictionaryStore } from './I18nProvider';

/**
 * The Phase 1 preview's texts: both full dictionaries, bundled and always ready (Q-1 a keeps the
 * preview exactly as approved). The real product never imports this file (static check P-19).
 */
const all: Record<string, Dict> = { ar: ar as Dict, en: en as Dict };
export const bundledStore: DictionaryStore = {
  get: (lang) => all[lang],
  ensure: () => Promise.resolve(),
  subscribe: () => () => {},
  version: () => 0,
};
