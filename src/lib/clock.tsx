import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

/**
 * A-2 (approved 2026-11-07): the reference clock for all academic mock content is a fixed
 * instant, shown in the student's chosen time zone. It never affects the D-04 subscription
 * state, which keeps using the real clock of the 1C session.
 */
export const DEFAULT_REFERENCE = '2026-11-10T08:15:00Z';

export interface ClockValue {
  /** "Now" for academic content. */
  now: Date;
  mode: 'fixed' | 'live';
  reference: string;
  setReference: (iso: string) => void;
  setMode: (m: 'fixed' | 'live') => void;
  reset: () => void;
}

const ClockContext = createContext<ClockValue | null>(null);

export function ClockProvider({ children, initial = DEFAULT_REFERENCE }: { children: ReactNode; initial?: string }) {
  const [reference, setReference] = useState(initial);
  const [mode, setMode] = useState<'fixed' | 'live'>('fixed');
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (mode !== 'live') return undefined;
    const id = window.setInterval(() => setTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [mode]);
  const value = useMemo<ClockValue>(() => ({
    now: mode === 'live' ? new Date(tick) : new Date(reference),
    mode,
    reference,
    setReference,
    setMode: (m) => { setTick(Date.now()); setMode(m); },
    reset: () => { setReference(DEFAULT_REFERENCE); setMode('fixed'); },
  }), [mode, reference, tick]);
  return <ClockContext.Provider value={value}>{children}</ClockContext.Provider>;
}

export function useClock(): ClockValue {
  const ctx = useContext(ClockContext);
  if (!ctx) throw new Error('useClock must be used inside <ClockProvider>');
  return ctx;
}
