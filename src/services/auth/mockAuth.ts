import { AuthError, type AuthService, type Session, type SignUpInput } from './types';

/**
 * In-memory simulation of AuthService for the preview (D-17).
 * - No network, no storage: the session lives in a variable and is lost on reload.
 * - No fixed demo accounts or passwords: any well-formed input is accepted, and the
 *   reviewer picks the outcome from the simulation panel.
 */
export type SimScenario = 'active' | 'expiring' | 'pending' | 'suspended' | 'readOnly' | 'locked' | 'invalid' | 'network';
export const simScenarios: SimScenario[] = ['active', 'expiring', 'pending', 'suspended', 'readOnly', 'locked', 'invalid', 'network'];
/** Offsets used by the simulation (hours relative to now). */
export const SIM_HOURS = { activeFor: 30 * 24, expiringIn: 2 * 24, readOnlySince: 20, lockedSince: 80 } as const;

export interface SimulationController {
  getScenario(): SimScenario;
  setScenario(s: SimScenario): void;
  /** Re-applies the chosen state to the current session (not for invalid/network). */
  applyToSession(): boolean;
  callCount(): number;
  onChange(listener: () => void): () => void;
}

export interface MockAuthOptions { delayMs?: number; now?: () => Date; initialScenario?: SimScenario }

const HOUR = 3600 * 1000;

export function createMockAuth(opts: MockAuthOptions = {}): { service: AuthService; simulation: SimulationController } {
  const delayMs = opts.delayMs ?? 600;
  const now = opts.now ?? (() => new Date());
  let scenario: SimScenario = opts.initialScenario ?? 'active';
  let session: Session | null = null;
  let calls = 0;
  let ids = 0;
  const sessionListeners = new Set<(s: Session | null) => void>();
  const simListeners = new Set<() => void>();

  const emit = () => { sessionListeners.forEach((l) => l(session)); simListeners.forEach((l) => l()); };
  const wait = () => new Promise<void>((r) => setTimeout(r, delayMs));
  const at = (hours: number) => new Date(now().getTime() + hours * HOUR).toISOString();

  function stateFor(s: SimScenario): Pick<Session, 'accountStatus' | 'subscriptionExpiresAt' | 'suspensionReason'> {
    switch (s) {
      case 'pending': return { accountStatus: 'pending', subscriptionExpiresAt: null, suspensionReason: null };
      case 'suspended': return { accountStatus: 'suspended', subscriptionExpiresAt: at(SIM_HOURS.activeFor), suspensionReason: null };
      case 'expiring': return { accountStatus: 'active', subscriptionExpiresAt: at(SIM_HOURS.expiringIn), suspensionReason: null };
      case 'readOnly': return { accountStatus: 'active', subscriptionExpiresAt: at(-SIM_HOURS.readOnlySince), suspensionReason: null };
      case 'locked': return { accountStatus: 'active', subscriptionExpiresAt: at(-SIM_HOURS.lockedSince), suspensionReason: null };
      default: return { accountStatus: 'active', subscriptionExpiresAt: at(SIM_HOURS.activeFor), suspensionReason: null };
    }
  }

  async function request(): Promise<void> {
    calls++;
    emit();
    await wait();
    if (scenario === 'network') throw new AuthError('network');
  }

  const service: AuthService = {
    getSession: () => session,
    onChange(listener) { sessionListeners.add(listener); return () => { sessionListeners.delete(listener); }; },
    async signIn(email) {
      await request();
      if (scenario === 'invalid') throw new AuthError('invalid_credentials');
      const clean = email.trim().toLowerCase();
      session = { user: { id: `sim-${++ids}`, fullName: clean.split('@')[0], email: clean, phone: null }, ...stateFor(scenario) };
      emit();
      return session;
    },
    async signUp(input: SignUpInput) {
      await request();
      session = {
        user: { id: `sim-${++ids}`, fullName: input.fullName.trim(), email: input.email.trim().toLowerCase(), phone: input.phone },
        accountStatus: 'pending', subscriptionExpiresAt: null, suspensionReason: null,
      };
      emit();
      return session;
    },
    async requestPasswordReset() {
      await request();
    },
    async signOut() {
      session = null;
      emit();
    },
  };

  const simulation: SimulationController = {
    getScenario: () => scenario,
    setScenario(s) { scenario = s; emit(); },
    applyToSession() {
      if (!session || scenario === 'invalid' || scenario === 'network') return false;
      session = { ...session, ...stateFor(scenario) };
      emit();
      return true;
    },
    callCount: () => calls,
    onChange(listener) { simListeners.add(listener); return () => { simListeners.delete(listener); }; },
  };

  return { service, simulation };
}
