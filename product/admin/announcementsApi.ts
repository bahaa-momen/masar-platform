import type { SupabaseClient } from '@supabase/supabase-js';
import { instantFromWall, parseKey, zonedParts } from '../../src/lib/tz';

/**
 * Phase 8A (Q-59 a) — platform announcements from the admin side. Every change is a database
 * function that checks announcements.manage + AAL2 and writes the audit entry
 * (admin_announcement_save / admin_announcement_stop). This file never touches a student's content.
 */
export interface AdminAnnouncement {
  id: string; title: string; body: string; linkUrl: string | null; startsAt: string; endsAt: string | null; stoppedAt: string | null; createdAt: string; updatedAt: string;
}
export type AnnouncementStatus = 'scheduled' | 'running' | 'ended' | 'stopped';
const COLS = 'id,title,body,link_url,starts_at,ends_at,stopped_at,created_at,updated_at';

export type AnnErrorCode = 'forbidden' | 'notFound' | 'title' | 'body' | 'link' | 'ends' | 'starts' | 'state' | 'limit' | 'network' | 'unknown';
export class AnnError extends Error {
  constructor(public code: AnnErrorCode, message?: string) { super(message ?? code); }
}
export function toAnnError(e: unknown): AnnError {
  if (e instanceof AnnError) return e;
  const m = (e as { message?: string } | null)?.message ?? String(e);
  if (/forbidden|mfa_required|row-level security|permission denied/i.test(m)) return new AnnError('forbidden', m);
  if (/not_found/.test(m)) return new AnnError('notFound', m);
  const inv = /invalid:(title|body|link|ends|starts)/.exec(m);
  if (inv) return new AnnError(inv[1] as AnnErrorCode, m);
  if (/limit:/.test(m)) return new AnnError('limit', m);
  if (/\bstate\b/.test(m)) return new AnnError('state', m);
  if (/Failed to fetch|NetworkError|network/i.test(m)) return new AnnError('network', m);
  return new AnnError('unknown', m);
}

type Row = Record<string, unknown>;
const toAnn = (r: Row): AdminAnnouncement => ({
  id: String(r.id), title: String(r.title), body: String(r.body ?? ''), linkUrl: r.link_url ? String(r.link_url) : null,
  startsAt: new Date(String(r.starts_at)).toISOString(), endsAt: r.ends_at ? new Date(String(r.ends_at)).toISOString() : null,
  stoppedAt: r.stopped_at ? new Date(String(r.stopped_at)).toISOString() : null, createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

export function statusOf(a: Pick<AdminAnnouncement, 'startsAt' | 'endsAt' | 'stoppedAt'>, now: Date): AnnouncementStatus {
  if (a.stoppedAt) return 'stopped';
  if (new Date(a.startsAt).getTime() > now.getTime()) return 'scheduled';
  if (a.endsAt && new Date(a.endsAt).getTime() <= now.getTime()) return 'ended';
  return 'running';
}

export async function loadAnnouncements(sb: SupabaseClient): Promise<AdminAnnouncement[]> {
  const { data, error } = await sb.from('announcements').select(COLS).order('created_at', { ascending: false }).limit(1000);
  if (error) throw toAnnError(error);
  return ((data ?? []) as Row[]).map(toAnn);
}
export async function saveAnnouncement(sb: SupabaseClient, id: string | null, f: { title: string; body: string; link: string; startsAt: string | null; endsAt: string | null }): Promise<string> {
  const { data, error } = await sb.rpc('admin_announcement_save', {
    p_id: id, p_title: f.title.trim(), p_body: f.body.trim(), p_link: f.link.trim() || null, p_starts: f.startsAt, p_ends: f.endsAt,
  });
  if (error) throw toAnnError(error);
  return String(data);
}
export async function stopAnnouncement(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.rpc('admin_announcement_stop', { p_id: id });
  if (error) throw toAnnError(error);
}

// ------------------------------------------------------------------ the form (pure)

export interface AnnForm { title: string; body: string; link: string; startNow: boolean; startDate: string; startTime: string; endDate: string; endTime: string }
export const TITLE_MAX = 120;
export const BODY_MAX = 2000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const validDate = (d: string) => { if (!DATE.test(d)) return false; const { y, m, d: day } = parseKey(d); const x = new Date(Date.UTC(y, m - 1, day)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === day; };
const instant = (date: string, time: string, zone: string): string | null => {
  if (!validDate(date) || !HM.test(time)) return null;
  const { y, m, d } = parseKey(date);
  return instantFromWall(y, m, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)), zone).toISOString();
};
/** https only, no spaces or quotes (the database checks the same); "example.org" gets https:// added. */
export function normalLink(v: string): string | null {
  const s = v.trim();
  if (!s) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  if (!/^https:\/\/[^\s<>"'\\]+$/i.test(withScheme) || withScheme.length > 500) return null;
  try { const u = new URL(withScheme); return u.protocol === 'https:' && u.hostname.includes('.') ? withScheme : null; } catch { return null; }
}
export function annErrors(f: AnnForm, zone: string, now: Date): Partial<Record<'title' | 'body' | 'link' | 'start' | 'end', string>> {
  const e: Partial<Record<'title' | 'body' | 'link' | 'start' | 'end', string>> = {};
  if (!f.title.trim()) e.title = 'title'; else if (f.title.trim().length > TITLE_MAX) e.title = 'titleLong';
  if (f.body.length > BODY_MAX) e.body = 'body';
  if (normalLink(f.link) === null) e.link = 'link';
  const start = f.startNow ? now.toISOString() : instant(f.startDate, f.startTime, zone);
  if (!f.startNow && !start) e.start = 'start';
  const hasEnd = Boolean(f.endDate || f.endTime);
  const end = hasEnd ? instant(f.endDate, f.endTime, zone) : null;
  if (hasEnd && !end) e.end = 'end';
  else if (end && (end <= (start ?? now.toISOString()) || new Date(end).getTime() <= now.getTime())) e.end = 'endAfter';
  return e;
}
export function annPayload(f: AnnForm, zone: string): { title: string; body: string; link: string; startsAt: string | null; endsAt: string | null } {
  return {
    title: f.title.trim(), body: f.body.trim(), link: normalLink(f.link) ?? '',
    startsAt: f.startNow ? null : instant(f.startDate, f.startTime, zone),
    endsAt: f.endDate || f.endTime ? instant(f.endDate, f.endTime, zone) : null,
  };
}
const wall = (iso: string, zone: string): { date: string; time: string } => {
  const p = zonedParts(new Date(iso), zone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` };
};
export function formOf(a: AdminAnnouncement | null, zone: string): AnnForm {
  if (!a) return { title: '', body: '', link: '', startNow: true, startDate: '', startTime: '', endDate: '', endTime: '' };
  const s = wall(a.startsAt, zone);
  const e = a.endsAt ? wall(a.endsAt, zone) : { date: '', time: '' };
  return { title: a.title, body: a.body, link: a.linkUrl ?? '', startNow: false, startDate: s.date, startTime: s.time, endDate: e.date, endTime: e.time };
}

// ------------------------------------------------------------------ Phase 8C: the daily tips (Q-65 c)
export type TipOccasion = 'general' | 'ramadan' | 'semester_start' | 'exams';
export const TIP_OCCASIONS: TipOccasion[] = ['general', 'ramadan', 'semester_start', 'exams'];
export const TIP_MAX = 300;
export interface AdminTip { id: string; body: string; occasion: TipOccasion; active: boolean; updatedAt: string }

export async function loadTipsAdmin(sb: SupabaseClient): Promise<AdminTip[]> {
  const { data, error } = await sb.from('daily_tips').select('id,body,occasion,active,updated_at').order('created_at', { ascending: true }).limit(1000);
  if (error) throw toAnnError(error);
  return ((data ?? []) as Row[]).map((r) => ({ id: String(r.id), body: String(r.body), occasion: String(r.occasion) as TipOccasion, active: r.active !== false, updatedAt: String(r.updated_at) }));
}
/** Create (id null) or edit; turning a tip off is an edit with active = false. Audited by the database. */
export async function saveTip(sb: SupabaseClient, id: string | null, f: { body: string; occasion: TipOccasion; active: boolean }): Promise<string> {
  const { data, error } = await sb.rpc('admin_tip_save', { p_id: id, p_body: f.body.trim(), p_occasion: f.occasion, p_active: f.active });
  if (error) throw toAnnError(error);
  return String(data);
}
