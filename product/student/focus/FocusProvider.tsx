import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useToast } from '../../../src/components/ui';
import { useAccess } from '../../../src/features/app/common';
import {
  DEFAULT_FOCUS, deleteSession, loadFocusSettings, loadOpenSession, loadPauses, startSession, stepSession, toAcademicError, zoneOf,
  type AcademicError, type FocusSettings, type SessionLinks, type SessionPause, type SessionStatus, type StudySession,
} from '../courses/api';
import { BEAT_MS, clockOffset, timerPhase, type TimerPhase } from './model';

/**
 * Phase 4A: the one running study session of the student, for the whole student app (so the
 * timer keeps counting while the student opens a lecture or a task in between).
 *
 * The server owns every time (Q-13 a). This provider only:
 *   - sends the student's steps (start, pause, break, resume, finish, delete),
 *   - beats every 30 seconds while a session runs or is on a break, and at once when the page
 *     becomes visible again — after more than 3 minutes without a beat the server stops the
 *     clock at the last beat and the student chooses what to do,
 *   - shows the clock from the server's times (with the measured server-clock offset),
 *   - rings / shows the end of each interval and, if the student asked for it, moves on by itself.
 * Nothing is kept in browser storage.
 */
export type FocusAlert = 'focusDone' | 'breakDone' | null;
interface Open { session: StudySession; pauses: SessionPause[] }

interface FocusApi {
  loading: boolean;
  loadError: AcademicError['code'] | null;
  settings: FocusSettings;
  setSettings: (f: FocusSettings) => void;
  open: Open | null;
  /** Server-adjusted now (ms), updated every second while a session is open. */
  now: number;
  phase: TimerPhase | null;
  busy: boolean;
  alert: FocusAlert;
  dismissAlert: () => void;
  /** The session finished last in this page (for the "recorded" summary). */
  lastFinished: StudySession | null;
  /** Grows after every start / finish / delete, so the pages reload the student's data. */
  version: number;
  writeReason: string | undefined;
  /** Phase 4B: `planItemId` = the plan item the session is started from. */
  start: (links: SessionLinks, plannedMinutes: number | null, planItemId?: string | null) => Promise<boolean>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  startBreak: () => Promise<void>;
  skipBreak: () => Promise<void>;
  finish: () => Promise<StudySession | null>;
  discard: () => Promise<boolean>;
  reload: () => Promise<void>;
}

const Ctx = createContext<FocusApi | null>(null);
export function useFocus(): FocusApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFocus outside FocusProvider');
  return v;
}
export const useFocusMaybe = (): FocusApi | null => useContext(Ctx);

// ------------------------------------------------------------------ sound (generated, no file)

let audio: AudioContext | null = null;
/** Must run inside a click (browsers allow sound only after the student acted). */
function unlockAudio(): void {
  try {
    const A = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!A) return;
    audio = audio ?? new A();
    if (audio.state === 'suspended') void audio.resume();
  } catch { audio = null; }
}
/**
 * The end-of-interval alert (owner, 2026-11-26: louder and longer): a three-note bell, played three
 * times (~4.5 s). Each note is a triangle wave with a soft octave on top and a long ring; a compressor
 * keeps it loud without distortion. On phones that allow it the device also vibrates.
 */
function chime(): void {
  try { navigator.vibrate?.([500, 250, 500, 250, 500]); } catch { /* no vibration */ }
  try {
    if (!audio) return;
    const ctx = audio;
    const t0 = ctx.currentTime + 0.02;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 4;
    const master = ctx.createGain();
    master.gain.value = 1;
    master.connect(comp).connect(ctx.destination);
    const note = (at: number, freq: number) => {
      ([[freq, 'triangle', 0.9], [freq * 2, 'sine', 0.25]] as const).forEach(([f, type, peak]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(peak, at + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
        o.connect(g).connect(master);
        o.start(at);
        o.stop(at + 1.15);
      });
    };
    [0, 1.5, 3].forEach((r) => { note(t0 + r, 660); note(t0 + r + 0.22, 830); note(t0 + r + 0.44, 990); });
  } catch { /* no sound available: the visual alert still shows */ }
}

type WakeLockLike = { release: () => Promise<void> };

export function FocusProvider({ children }: { children: ReactNode }) {
  const { t, settings: appSettings } = useApp();
  const toast = useToast();
  const access = useAccess();
  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<AcademicError['code'] | null>(null);
  const [settings, setSettings] = useState<FocusSettings>(DEFAULT_FOCUS);
  const [open, setOpen] = useState<Open | null>(null);
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState<FocusAlert>(null);
  const [lastFinished, setLastFinished] = useState<StudySession | null>(null);
  const [version, setVersion] = useState(0);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;
  const inFlight = useRef(false);
  const handled = useRef<Set<string>>(new Set());

  const fail = useCallback((e: unknown) => {
    const err = toAcademicError(e);
    toast.show(t(`product.student.courses.errors.${err.code}`), 'error');
    return err.code;
  }, [toast, t]);

  /** One step (or a beat when `status` is the current one). Returns the new row, or null on failure. */
  const step = useCallback(async (status: SessionStatus, cycles?: number, quiet = false): Promise<StudySession | null> => {
    const cur = openRef.current;
    if (!cur || writeReason) return null;
    if (inFlight.current && quiet) return null;
    inFlight.current = true;
    const sent = Date.now();
    try {
      const row = await stepSession(cur.session.id, status, cycles);
      setOffset(clockOffset(row.updatedAt, sent, Date.now()));
      if (row.status === 'finished') {
        setOpen(null);
        setLastFinished(row);
        setVersion((v) => v + 1);
      } else {
        const pauses = await loadPauses(row.id);
        setOpen({ session: row, pauses });
      }
      return row;
    } catch (e) {
      const code = quiet ? toAcademicError(e).code : fail(e);
      if (code === 'notFound') { setOpen(null); setVersion((v) => v + 1); }
      return null;
    } finally {
      inFlight.current = false;
    }
  }, [writeReason, fail]);

  const reload = useCallback(async () => {
    try {
      const [f, o] = await Promise.all([loadFocusSettings(), loadOpenSession()]);
      setSettings(f);
      setOpen(o);
      setLoadError(null);
      // the first beat right away: it measures the server clock and tells whether the page was away
      if (o && (o.session.status === 'running' || o.session.status === 'break') && !writeReason) {
        openRef.current = o;
        await step(o.session.status, undefined, true);
      }
    } catch (e) {
      setLoadError(toAcademicError(e).code);
    } finally {
      setLoading(false);
    }
  }, [step, writeReason]);

  useEffect(() => { void reload(); }, [reload]);

  const status = open?.session.status;
  // beats (Q-13 a)
  useEffect(() => {
    if (status !== 'running' && status !== 'break') return;
    const id = window.setInterval(() => { void step(openRef.current?.session.status ?? 'running', undefined, true); }, BEAT_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void step(openRef.current?.session.status ?? 'running', undefined, true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [status, step]);
  // the clock
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);
  // keep the screen on while the timer runs, if the student wants it and the browser allows it
  useEffect(() => {
    if (status !== 'running' || !settings.keepScreenOn) return;
    const nav = navigator as Navigator & { wakeLock?: { request: (k: 'screen') => Promise<WakeLockLike> } };
    if (!nav.wakeLock) return;
    let lock: WakeLockLike | null = null;
    let gone = false;
    const get = () => { nav.wakeLock!.request('screen').then((l) => { if (gone) void l.release(); else lock = l; }).catch(() => {}); };
    get();
    const onVisible = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { gone = true; document.removeEventListener('visibilitychange', onVisible); if (lock) void lock.release().catch(() => {}); };
  }, [status, settings.keepScreenOn]);

  const now = tick + offset;
  const phase = open ? timerPhase(open.session, open.pauses, settings, now) : null;

  // end of an interval: ring, show, and move on by itself if the student asked for it
  const phaseKey = open && phase && (phase.phase === 'focus' || phase.phase === 'break') && phase.over
    ? `${open.session.id}:${phase.phase}:${phase.phase === 'focus' ? open.session.segmentStartedAt : open.pauses.find((p) => !p.resumedAt)?.id ?? ''}` : '';
  useEffect(() => {
    if (!phaseKey || handled.current.has(phaseKey)) return;
    handled.current.add(phaseKey);
    const isFocus = phaseKey.split(':')[1] === 'focus';
    if (settings.sound) chime();
    setAlert(isFocus ? 'focusDone' : 'breakDone');
    if (settings.autoContinue && !writeReason) {
      const cur = openRef.current;
      if (cur) void step(isFocus ? 'break' : 'running', isFocus ? cur.session.cycles + 1 : undefined);
    }
  }, [phaseKey, settings.sound, settings.autoContinue, writeReason, step]);

  const act = useCallback(async (status2: SessionStatus, cycles?: number) => {
    unlockAudio();
    setBusy(true);
    setAlert(null);
    const row = await step(status2, cycles);
    setBusy(false);
    return row;
  }, [step]);

  const value = useMemo<FocusApi>(() => ({
    loading, loadError, settings, setSettings, open, now, phase, busy, alert, dismissAlert: () => setAlert(null), lastFinished, version, writeReason, reload,
    start: async (links, plannedMinutes, planItemId = null) => {
      if (writeReason) return false;
      unlockAudio();
      setBusy(true);
      const sent = Date.now();
      try {
        const row = await startSession(links, plannedMinutes, zoneOf(appSettings.timeZone), planItemId);
        setOffset(clockOffset(row.updatedAt, sent, Date.now()));
        setOpen({ session: row, pauses: [] });
        setLastFinished(null);
        setAlert(null);
        setVersion((v) => v + 1);
        return true;
      } catch (e) {
        const code = fail(e);
        if (code === 'sessionOpen') await reload();
        return false;
      } finally {
        setBusy(false);
      }
    },
    pause: async () => { await act('paused'); },
    resume: async () => { await act('running'); },
    startBreak: async () => { const c = openRef.current; if (c) await act('break', c.session.cycles + 1); },
    skipBreak: async () => { const c = openRef.current; if (c) await act('running', c.session.cycles + 1); },
    finish: async () => act('finished'),
    discard: async () => {
      const c = openRef.current;
      if (!c || writeReason) return false;
      setBusy(true);
      try {
        await deleteSession(c.session.id);
        setOpen(null);
        setAlert(null);
        setVersion((v) => v + 1);
        return true;
      } catch (e) {
        fail(e);
        return false;
      } finally {
        setBusy(false);
      }
    },
  }), [loading, loadError, settings, open, now, phase, busy, alert, lastFinished, version, writeReason, reload, act, fail, appSettings.timeZone]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
