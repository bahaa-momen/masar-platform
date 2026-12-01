import type { IconName } from '../../components/icons/Icon';
import type { PermKey } from './model';

export type AdminSectionId = 'overview' | 'students' | 'subscriptions' | 'support' | 'feedback' | 'staff' | 'contact' | 'audit' | 'settings' | 'library' | 'announcements' | 'pricing' | 'access';

export interface AdminSection {
  id: AdminSectionId;
  icon: IconName;
  /** Permission needed to open the section (Phase 0 §2.3). */
  perm: PermKey;
  /** Shown locked for everyone until a pending decision is approved. */
  pending?: string;
  /** Phase 6C: exists only where the running mode provides the page (the product); hidden in the preview. */
  productOnly?: boolean;
  /** 14 (owner: "a richer, easier panel"): the sidebar group it sits in. */
  group: AdminGroupId;
}

export type AdminGroupId = 'main' | 'people' | 'money' | 'content' | 'system';
export const ADMIN_GROUPS: AdminGroupId[] = ['main', 'people', 'money', 'content', 'system'];
/** The sections a phone shows in the bottom bar, in order (the rest are under "More"). */
export const ADMIN_TABS: AdminSectionId[] = ['overview', 'students', 'subscriptions', 'support', 'pricing', 'feedback'];

export const ADMIN_SECTIONS: AdminSection[] = [
  { id: 'overview', icon: 'chart', perm: 'reports.view', group: 'main' },
  { id: 'students', icon: 'users', perm: 'users.view', group: 'people' },
  { id: 'subscriptions', icon: 'ticket', perm: 'subscriptions.view', group: 'money' },
  { id: 'support', icon: 'help', perm: 'tickets.view', group: 'people' },
  { id: 'feedback', icon: 'star', perm: 'feedback.view', group: 'people' },
  { id: 'staff', icon: 'shield', perm: 'staff.manage', group: 'system' },
  { id: 'contact', icon: 'chat', perm: 'contact.own', group: 'content' },
  { id: 'audit', icon: 'log', perm: 'audit.view', group: 'system' },
  { id: 'settings', icon: 'settings', perm: 'settings.manage', group: 'system' },
  { id: 'library', icon: 'folder', perm: 'library.manage', productOnly: true, group: 'content' },
  { id: 'announcements', icon: 'chat', perm: 'announcements.manage', productOnly: true, group: 'content' },
  { id: 'pricing', icon: 'ticket', perm: 'pricing.manage', productOnly: true, group: 'money' },
  { id: 'access', icon: 'lock', perm: 'access.exceptional', pending: 'D-05', group: 'system' },
];

export const adminSection = (id: string) => ADMIN_SECTIONS.find((s) => s.id === id) ?? null;
export const adminHref = (section: AdminSectionId, id?: string) => `#admin/${section}${id ? `/${encodeURIComponent(id)}` : ''}`;

export interface AdminPath { section: string; id: string | null }

/** '#admin/students/stu-1' → { section: 'students', id: 'stu-1' }; bare '#admin' → null (redirect). */
export function parseAdminHash(hash: string): AdminPath | null {
  const m = /^#admin\/([^/?#]+)(?:\/([^/?#]+))?\/?$/.exec(hash);
  if (!m) return null;
  let id: string | null = null;
  try { id = m[2] ? decodeURIComponent(m[2]) : null; } catch { id = m[2] ?? null; }
  return { section: m[1], id };
}
