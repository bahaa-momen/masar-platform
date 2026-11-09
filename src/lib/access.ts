import { EXPIRING_SOON_DAYS, READ_ONLY_WINDOW_MS } from '../config/subscription';

/**
 * D-04 (final) as a pure function. Decides which screen to show and which
 * actions to offer. It enforces nothing: in the real product the same rule
 * is applied on the server (RLS / server functions).
 */
export type AccessState = 'full' | 'readOnly' | 'locked';

export interface Access {
  state: AccessState;
  canRead: boolean;
  canWrite: boolean;
  canExport: boolean;
  expiresAt: Date | null;
  /** expiresAt + exactly 72 h. */
  readOnlyEndsAt: Date | null;
  /** Milliseconds left in the read-only window (only in readOnly). */
  msLeft: number | null;
  /** Full access that ends within EXPIRING_SOON_DAYS. */
  expiringSoon: boolean;
}

export function accessFor(expiresAt: Date | null, now: Date): Access {
  if (!expiresAt) {
    // No subscription record: no academic access (same rights as locked).
    return { state: 'locked', canRead: false, canWrite: false, canExport: false, expiresAt: null, readOnlyEndsAt: null, msLeft: null, expiringSoon: false };
  }
  const readOnlyEndsAt = new Date(expiresAt.getTime() + READ_ONLY_WINDOW_MS);
  const t = now.getTime();
  if (t < expiresAt.getTime()) {
    const expiringSoon = expiresAt.getTime() - t <= EXPIRING_SOON_DAYS * 864e5;
    return { state: 'full', canRead: true, canWrite: true, canExport: true, expiresAt, readOnlyEndsAt, msLeft: null, expiringSoon };
  }
  if (t < readOnlyEndsAt.getTime()) {
    return { state: 'readOnly', canRead: true, canWrite: false, canExport: true, expiresAt, readOnlyEndsAt, msLeft: readOnlyEndsAt.getTime() - t, expiringSoon: false };
  }
  return { state: 'locked', canRead: false, canWrite: false, canExport: false, expiresAt, readOnlyEndsAt, msLeft: null, expiringSoon: false };
}

export type AccountScreen = 'signedOut' | 'pending' | 'suspended' | 'app' | 'readOnly' | 'locked';

/** Account state first (D-03 activation, admin suspension), then subscription access (D-04). */
export function accountScreenFor(session: { accountStatus: 'pending' | 'active' | 'suspended'; subscriptionExpiresAt: string | null } | null, now: Date): AccountScreen {
  if (!session) return 'signedOut';
  if (session.accountStatus === 'pending') return 'pending';
  if (session.accountStatus === 'suspended') return 'suspended';
  const a = accessFor(session.subscriptionExpiresAt ? new Date(session.subscriptionExpiresAt) : null, now);
  return a.state === 'full' ? 'app' : a.state;
}
