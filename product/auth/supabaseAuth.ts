import { initOffline, keepAccount, keptAccount, offlineAccountIs, wipeOffline } from '../offline/offline';
import { forgetPushOnDevice } from '../pwa/push';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError, type AuthService, type Session, type SignUpInput } from '../../src/services/auth/types';
/** Phase 13C: the date of the terms and privacy texts (product.legalText); change it whenever they change. */
export const LEGAL_VERSION = '2026-11-30';

/**
 * Phase 2 — the AuthService contract of 1C implemented with Supabase Auth, so the
 * approved pages (login, register, forgot password, account) do not change.
 *
 * The session shown to the pages is built from public.my_account() (the server's
 * D-03 / D-04 decision), never from anything the browser decides.
 */

export type StaffRole = 'owner' | 'admin' | 'supervisor';

/** Extra facts the product needs besides the 1C Session (staff role, AAL2, permissions). */
export interface Account {
  userId: string;
  /** 13L: 'free' = the free plan (a new student, or after a paid subscription ended): she reads and writes. */
  access: 'pending' | 'free' | 'active' | 'read_only' | 'locked' | 'suspended' | 'deactivated';
  staffRole: StaffRole | null;
  aal2: boolean;
  permissions: string[];
}

interface MyAccount {
  id: string;
  display_name: string;
  email: string;
  whatsapp: string | null;
  account_status: 'pending' | 'active' | 'suspended';
  access: Account['access'];
  expires_at: string | null;
  staff_role: StaffRole | null;
  aal2: boolean;
  permissions: string[] | null;
}

export interface SupabaseAuth {
  service: AuthService;
  /** Resolves once the first session check is done (avoids a "signed out" flash). */
  ready: Promise<void>;
  getAccount(): Account | null;
  onAccount(listener: (a: Account | null) => void): () => void;
  /** Re-reads my_account() (after MFA verification, or when an admin changed the account). */
  refresh(): Promise<void>;
  client: SupabaseClient;
}

const iso = (v: string | null): string | null => (v ? new Date(v).toISOString() : null);

/**
 * 13L: the free plan has no end. The 1C contract (accessFor) knows only an end date, so a free account is
 * given this far date: full access, never "expiring soon". Pages that show a date check isFreeAccess first.
 */
export const FREE_UNTIL = '9999-12-31T00:00:00.000Z';
export const isFreeAccess = (access: Account['access'] | null | undefined): boolean => access === 'free';
/**
 * 13M-1: a student (not staff) whose state is 'read_only' = the owner stopped the free plan and she has no paid
 * time: she reads and exports, with no end date (staff keep 13's 72-hour window).
 */
export const isClosedAccess = (a: Pick<Account, 'access' | 'staffRole'> | null | undefined): boolean => !!a && a.access === 'read_only' && !a.staffRole;
/** The 1C contract shows read-only only inside expiresAt…+72 h, so a closed account is given an end one minute ago (re-read on every check). */
export const closedExpiry = (now: number = Date.now()): string => new Date(now - 60_000).toISOString();

/** my_account() → the 1C Session (the pages' contract). */
export function toSession(a: MyAccount, suspensionReason: string | null): Session {
  if (a.access === 'free') {
    return { user: { id: a.id, fullName: a.display_name, email: a.email, phone: a.whatsapp }, accountStatus: 'active', suspensionReason: null, subscriptionExpiresAt: FREE_UNTIL };
  }
  if (a.access === 'read_only' && !a.staff_role) {
    return { user: { id: a.id, fullName: a.display_name, email: a.email, phone: a.whatsapp }, accountStatus: 'active', suspensionReason: null, subscriptionExpiresAt: closedExpiry() };
  }
  return {
    user: { id: a.id, fullName: a.display_name, email: a.email, phone: a.whatsapp },
    accountStatus: a.access === 'pending' ? 'pending' : a.access === 'suspended' ? 'suspended' : a.account_status === 'pending' ? 'pending' : 'active',
    suspensionReason: a.access === 'suspended' ? suspensionReason : null,
    // A deactivated subscription (or none) has no end date → accessFor() gives "locked".
    subscriptionExpiresAt: a.access === 'deactivated' ? null : iso(a.expires_at),
  };
}

export function createSupabaseAuth(client: SupabaseClient, opts: { origin: () => string; language: () => 'ar' | 'en' }): SupabaseAuth {
  let session: Session | null = null;
  let account: Account | null = null;
  const sessionListeners = new Set<(s: Session | null) => void>();
  const accountListeners = new Set<(a: Account | null) => void>();
  let seq = 0;
  let lastTouch = 0; // W-7: when touch_seen was last called

  const emit = () => {
    sessionListeners.forEach((l) => l(session));
    accountListeners.forEach((l) => l(account));
  };
  const set = (s: Session | null, a: Account | null) => { session = s; account = a; emit(); };

  /**
   * Re-reads the account. Several refreshes may overlap (sign-in + the auth event it fires): only the
   * newest one writes, and every caller waits until the newest one has finished, so a caller never
   * sees a stale or missing session.
   */
  let latest: Promise<void> = Promise.resolve();
  async function load(mine: number): Promise<void> {
    const { data } = await client.auth.getSession();
    // Phase 11B: with no connection, a device where the student turned offline work on shows the
    // account as it was last seen (the sign-in cookie is still there; it is renewed when the connection returns).
    const fromDevice = async (): Promise<boolean> => {
      const k = await keptAccount();
      if (!k) return false;
      const a = k.account as MyAccount;
      if (mine === seq) set(toSession(a, k.reason), { userId: a.id, access: a.access, staffRole: a.staff_role, aal2: Boolean(a.aal2), permissions: a.permissions ?? [] });
      return true;
    };
    const unreachable = (message?: string) => (typeof navigator !== 'undefined' && navigator.onLine === false) || /fetch|network|load failed/i.test(message ?? '');
    if (!data.session) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false && await fromDevice()) return;
      if (mine === seq) set(null, null);
      return;
    }
    const uid = data.session.user.id;
    await offlineAccountIs(uid); // a copy kept for another account is deleted before anything is shown
    const [acc, prof] = await Promise.all([
      client.rpc('my_account'),
      client.from('profiles').select('suspension_reason').eq('id', uid).maybeSingle(),
    ]);
    if (mine !== seq) return; // a newer refresh will write
    if (acc.error || !acc.data) {
      if (unreachable(acc.error?.message) && await fromDevice()) return;
      // Signed in but the account row is unreadable: treat as signed out rather than guess a state.
      set(null, null);
      return;
    }
    const a = acc.data as MyAccount;
    const reason = (prof.data as { suspension_reason: string | null } | null)?.suspension_reason ?? null;
    void keepAccount(uid, { account: a, reason });
    // W-7: any use of the account counts (not only signing in); at most every 30 minutes, errors ignored
    if (Date.now() - lastTouch > 30 * 60_000) { lastTouch = Date.now(); void Promise.resolve(client.rpc('touch_seen')).catch(() => {}); }
    set(toSession(a, reason), {
      userId: a.id, access: a.access, staffRole: a.staff_role, aal2: Boolean(a.aal2), permissions: a.permissions ?? [],
    });
  }
  async function refresh(): Promise<void> {
    const mine = ++seq;
    const p = load(mine);
    latest = p;
    await p;
    while (mine !== seq) { const newer = latest; await newer; if (newer === latest) break; } // wait for the newest
  }

  // Never call Supabase inside the callback itself (it can deadlock the auth lock): defer.
  client.auth.onAuthStateChange((event) => {
    if (event === 'TOKEN_REFRESHED') return;
    setTimeout(() => { void refresh(); }, 0);
  });

  const ready = initOffline().then(() => refresh()).catch(() => set(null, null));

  // An admin may activate or suspend the account at any time: re-check now and then.
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => { void refresh(); });
    window.setInterval(() => { if (session) void refresh(); }, 60_000);
  }

  const callback = (next: string) => `${opts.origin()}/auth/callback?next=${encodeURIComponent(next)}`;

  const service: AuthService = {
    getSession: () => session,
    onChange(listener) { sessionListeners.add(listener); return () => { sessionListeners.delete(listener); }; },

    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === 'email_not_confirmed') throw new AuthError('email_not_confirmed');
        if (code === 'invalid_credentials' || error.status === 400) throw new AuthError('invalid_credentials');
        throw new AuthError('network');
      }
      await refresh();
      if (!session) throw new AuthError('network');
      return session;
    },

    async signUp(input: SignUpInput) {
      const { data, error } = await client.auth.signUp({
        email: input.email.trim().toLowerCase(),
        password: input.password,
        options: {
          emailRedirectTo: callback('account'),
          data: { display_name: input.fullName.trim(), whatsapp: input.phone, language: opts.language(), invite_code: input.inviteCode?.trim().toUpperCase() || null,
            address_as: input.addressAs === 'm' || input.addressAs === 'f' ? input.addressAs : null,
            // Phase 13C: the consent and the version (date) of the texts she read; the database records them
            terms_accepted: input.acceptedTerms === true, terms_version: LEGAL_VERSION },
        },
      });
      if (error) throw new AuthError('network');
      if (!data.session) return null; // confirmation e-mail sent (same answer for an existing address)
      await refresh();
      return session;
    },

    async requestPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: callback('reset-password') });
      if (error) throw new AuthError('network');
    },

    async signOut() {
      // Phase 11B (Q-94 a): everything kept on this device goes first, whatever happens next.
      await wipeOffline();
      await forgetPushOnDevice(); // Phase 11E: this device stops receiving this account's notifications
      const { error } = await client.auth.signOut();
      // with no connection the server cannot be told; the device still forgets the session
      if (error) await client.auth.signOut({ scope: 'local' });
      set(null, null);
    },

    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw new AuthError('network');
    },
  };

  return {
    service,
    ready,
    client,
    refresh,
    getAccount: () => account,
    onAccount(listener) { accountListeners.add(listener); return () => { accountListeners.delete(listener); }; },
  };
}
