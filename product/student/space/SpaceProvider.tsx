import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  DEFAULT_SPACE, avatarUrl, loadSpace, loadTips, loadVerses, saveSpace,
  type DailyTip, type PersonalSpace, type PersonalSpaceInput, type SectionVerse,
} from '../courses/api';

/**
 * Phase 8C: «my space» for the whole app (the home page's widgets, the menu's order, the default
 * views, the verses and the tip switches, her picture). Loaded once above the pages; until it
 * arrives (or if it fails) the defaults apply, so nothing waits for it.
 */
interface SpaceValue {
  space: PersonalSpace;
  ready: boolean;
  tips: DailyTip[];
  /** Phase 10E: the approved verses, from the database (managed by the owner). */
  verses: SectionVerse[];
  /** false until the verses were asked for (so the "show verses" switch does not flicker away). */
  versesReady: boolean;
  avatar: string | null;
  save(v: PersonalSpaceInput): Promise<void>;
  reloadAvatar(): Promise<void>;
}

const Ctx = createContext<SpaceValue | null>(null);
const FALLBACK: SpaceValue = { space: DEFAULT_SPACE, ready: false, tips: [], verses: [], versesReady: false, avatar: null, save: async () => undefined, reloadAvatar: async () => undefined };

export function SpaceProvider({ children }: { children: ReactNode }) {
  const [space, setSpace] = useState<PersonalSpace>(DEFAULT_SPACE);
  const [ready, setReady] = useState(false);
  const [tips, setTips] = useState<DailyTip[]>([]);
  const [verses, setVerses] = useState<SectionVerse[]>([]);
  const [versesReady, setVersesReady] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);
  const reloadAvatar = useCallback(async () => { try { setAvatar(await avatarUrl()); } catch { setAvatar(null); } }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      try { const s = await loadSpace(); if (live) setSpace(s); } catch { /* defaults */ }
      if (live) setReady(true);
      try { const x = await loadTips(); if (live) setTips(x); } catch { /* no tip */ }
      try { const v = await loadVerses(); if (live) setVerses(v); } catch { /* no verse */ }
      if (live) setVersesReady(true);
    })();
    void reloadAvatar();
    return () => { live = false; };
  }, [reloadAvatar]);
  const save = useCallback(async (v: PersonalSpaceInput) => {
    const next = await saveSpace(space, v);
    setSpace(next);
  }, [space]);
  const value = useMemo(() => ({ space, ready, tips, verses, versesReady, avatar, save, reloadAvatar }), [space, ready, tips, verses, versesReady, avatar, save, reloadAvatar]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSpace = (): SpaceValue => useContext(Ctx) ?? FALLBACK;
