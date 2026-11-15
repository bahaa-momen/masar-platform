import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useAuth } from '../../../src/services/auth';
import { useToast } from '../../../src/components/ui';
import { useNow } from '../../../src/lib/useNow';
import { useAccess } from '../../../src/features/app/common';
import { usePrefsSync } from '../PrefsSync';
import { todayIn } from '../courses/model';
import {
  createReminder, deleteReminder, loadNotifySources, markNotices, saveNotifySettings, toAcademicError, updateReminder,
  type AcademicErrorCode, type NoticeMark, type NotifySettingsInput, type NotifySources, type ReminderTarget,
} from '../courses/api';
import { buildNotices, popCandidates, unreadOf, type Notice } from './model';
import { useNoticeText } from './text';

/**
 * Phase 8A — the notification centre's data, above every page (the bell is in the top bar and the
 * reminders are on the item pages). Q-57 (a): the notifications are recomputed every 30 seconds from
 * the student's records; the records are read again every 3 minutes, when the tab comes back, when
 * the page changes (at most every 30 seconds) and after every change made here.
 * Q-58 (a): when the student turned it on and the browser allows it, a new notification (unread,
 * of the last 15 minutes) is also shown by the browser — only while this tab is open and not in front.
 */
type Status = 'loading' | 'ready' | 'error';
interface NotifyApi {
  status: Status;
  sources: NotifySources | null;
  /** every notification, hidden ones flagged */
  notices: Notice[];
  unread: number;
  refresh: () => Promise<void>;
  mark: (keys: string[], state: NoticeMark) => Promise<boolean>;
  saveSettings: (v: NotifySettingsInput) => Promise<boolean>;
  addReminder: (target: ReminderTarget, remindAt: string, note: string) => Promise<AcademicErrorCode | null>;
  editReminder: (id: string, remindAt: string, note: string) => Promise<AcademicErrorCode | null>;
  removeReminder: (id: string) => Promise<AcademicErrorCode | null>;
  /** why nothing can be written now (D-04 read-only), or undefined */
  writeReason: string | undefined;
  now: Date;
}
const Ctx = createContext<NotifyApi | null>(null);

export function useNotify(): NotifyApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNotify outside NotifyProvider');
  return v;
}

const REFRESH_MS = 3 * 60000;
const ROUTE_MS = 30000;
/**
 * What the browser already alerted about, for as long as the app stays loaded (P-6: no browser
 * storage). After a reload a notification of the last 15 minutes may be alerted once more.
 */
const alerted = new Set<string>();

export function NotifyProvider({ children }: { children: ReactNode }) {
  const { t, settings } = useApp();
  const { session } = useAuth();
  const { weekStart } = usePrefsSync();
  const access = useAccess();
  const toast = useToast();
  const now = useNow(30000);
  const zone = settings.timeZone;
  const [status, setStatus] = useState<Status>('loading');
  const [sources, setSources] = useState<NotifySources | null>(null);
  const seq = useRef(0);
  const lastLoad = useRef(0);

  const refresh = useCallback(async () => {
    const n = ++seq.current;
    lastLoad.current = Date.now();
    try {
      const s = await loadNotifySources(todayIn(zone));
      if (n === seq.current) { setSources(s); setStatus('ready'); }
    } catch {
      if (n === seq.current) setStatus((x) => (x === 'ready' ? x : 'error'));
    }
  }, [zone]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - lastLoad.current > ROUTE_MS) void refresh(); };
    const onRoute = () => { if (Date.now() - lastLoad.current > ROUTE_MS) void refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('hashchange', onRoute);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('hashchange', onRoute); };
  }, [refresh]);

  const expiresAt = session?.subscriptionExpiresAt ?? null;
  // the clock of useNow can be up to 30 s behind what was just read (an announcement that starts "now")
  const notices = useMemo(() => (sources ? buildNotices({ sources, now: new Date(Math.max(now.getTime(), Date.now())), zone, weekStart, expiresAt }) : []),
    [sources, now, zone, weekStart, expiresAt]);
  const unread = unreadOf(notices).length;

  const errText = useCallback((code: AcademicErrorCode) => t(`product.student.courses.errors.${code}`), [t]);
  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;

  const mark = useCallback(async (keys: string[], state: NoticeMark) => {
    if (!keys.length || !sources) return true;
    // shown at once; put back if the database refuses
    const before = sources.states;
    const map = new Map(before.map((x) => [x.key, x]));
    const stamp = new Date().toISOString();
    for (const k of keys) {
      const old = map.get(k);
      map.set(k, state === 'unread' ? { key: k, readAt: null, hiddenAt: null }
        : { key: k, readAt: old?.readAt ?? stamp, hiddenAt: state === 'hidden' ? (old?.hiddenAt ?? stamp) : (old?.hiddenAt ?? null) });
    }
    setSources((s) => (s ? { ...s, states: [...map.values()] } : s));
    try {
      await markNotices(keys, state);
      return true;
    } catch (e) {
      setSources((s) => (s ? { ...s, states: before } : s));
      toast.show(errText(toAcademicError(e).code), 'error');
      return false;
    }
  }, [sources, toast, errText]);

  const run = useCallback(async (job: () => Promise<unknown>, success: string): Promise<AcademicErrorCode | null> => {
    try {
      await job();
      toast.show(success, 'success');
      await refresh();
      return null;
    } catch (e) {
      const code = toAcademicError(e).code;
      toast.show(errText(code), 'error');
      return code;
    }
  }, [toast, refresh, errText]);

  const N = 'product.student.notify';
  const saveSettings = useCallback(async (v: NotifySettingsInput) => {
    if (!sources) return false;
    return (await run(() => saveNotifySettings(sources.settings, v), t(`${N}.toast.settingsSaved`))) === null;
  }, [sources, run, t]);
  const addReminder = useCallback((target: ReminderTarget, at: string, note: string) => run(() => createReminder(target, at, note), t(`${N}.toast.reminderAdded`)), [run, t]);
  const editReminder = useCallback((id: string, at: string, note: string) => run(() => updateReminder(id, at, note), t(`${N}.toast.reminderSaved`)), [run, t]);
  const removeReminder = useCallback((id: string) => run(() => deleteReminder(id), t(`${N}.toast.reminderDeleted`)), [run, t]);

  // Q-58 (a): the browser's own alert, while this tab is open but not in front
  const text = useNoticeText();
  useEffect(() => {
    if (!sources) return;
    const fresh = popCandidates(notices, now, alerted);
    if (!fresh.length) return;
    const allowed = sources.settings.browser && typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted';
    for (const n of fresh) {
      alerted.add(n.key);
      if (allowed && document.visibilityState !== 'visible') {
        try {
          const { title, detail } = text(n);
          const pop = new window.Notification(title, { body: detail, tag: n.key });
          pop.onclick = () => { window.focus(); window.location.hash = n.href; void mark([n.key], 'read'); pop.close(); };
        } catch { /* some browsers only allow alerts from a service worker (Phase 11) */ }
      }
    }
  }, [notices, now, sources, text, mark]);

  const value = useMemo<NotifyApi>(() => ({ status, sources, notices, unread, refresh, mark, saveSettings, addReminder, editReminder, removeReminder, writeReason, now }),
    [status, sources, notices, unread, refresh, mark, saveSettings, addReminder, editReminder, removeReminder, writeReason, now]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
