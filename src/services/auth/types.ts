/**
 * Authentication contract used by every account screen. Phase 1C ships an
 * in-memory simulation (mockAuth.ts); Phase 2 implements the same interface
 * with Supabase Auth, so pages do not change.
 */
export type AccountStatus = 'pending' | 'active' | 'suspended';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  /** Optional WhatsApp number in international format (D-18). */
  phone: string | null;
}

export interface Session {
  user: AuthUser;
  accountStatus: AccountStatus;
  /** Shown to the student only if a supervisor recorded one. */
  suspensionReason: string | null;
  /** ISO-8601 UTC. null when there is no subscription yet. */
  subscriptionExpiresAt: string | null;
}

/** Phase 2: 'email_not_confirmed' (real sign-up confirms the e-mail first). */
export type AuthErrorCode = 'invalid_credentials' | 'email_not_confirmed' | 'network';

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode) {
    super(code);
    this.code = code;
  }
}

export interface SignUpInput {
  fullName: string;
  email: string;
  password: string;
  phone: string | null;
  acceptedTerms: boolean;
  /** Invite codes (product only): a friend's code, ignored by the database when unknown. */
  inviteCode?: string | null;
  /** 14A-4 (P-12): how the assistant addresses her/him (product only; null = not chosen = masculine). */
  addressAs?: 'm' | 'f' | null;
}

export interface AuthService {
  getSession(): Session | null;
  onChange(listener: (session: Session | null) => void): () => void;
  /** Rejects with AuthError('invalid_credentials') without saying whether the email exists. */
  signIn(email: string, password: string): Promise<Session>;
  /**
   * Self sign-up always ends in a pending account (D-03).
   * Phase 2: resolves to null when the e-mail must be confirmed first (no session yet).
   */
  signUp(input: SignUpInput): Promise<Session | null>;
  /** Resolves the same way whether or not the email is registered. */
  requestPasswordReset(email: string): Promise<void>;
  signOut(): Promise<void>;
  /** Phase 2: sets a new password for the signed-in user (after a reset or invitation link). */
  updatePassword?(password: string): Promise<void>;
}
