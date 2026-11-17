import { browserClient } from '../supabase/client';

/**
 * The signed-in student's own picture (Phase 8C bucket `avatars`, path `<uid>/avatar`), for the
 * account page. A small reader of its own so the account page does not load the whole student app.
 * Null when there is no picture (or it cannot be read): the page shows the initials instead.
 */
export async function ownAvatarUrl(userId: string): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data, error } = await browserClient().storage.from('avatars').createSignedUrl(`${userId}/avatar`, 3600);
    return error || !data?.signedUrl ? null : data.signedUrl;
  } catch { return null; }
}

/** Up to two initials of a name, in the name's own script ("Lina Haddad" → "LH"; Arabic names likewise). */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const first = (s: string) => Array.from(s)[0] ?? '';
  return (parts.length === 1 ? first(parts[0]) : first(parts[0]) + first(parts[parts.length - 1])).toUpperCase();
}

/** The first word of a name, for the greeting. */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Whole days left until `expiresAt` (rounded up; 0 when passed) — the same instant the access rules use. */
export const daysUntil = (expiresAt: Date, now: Date): number => Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 864e5));
