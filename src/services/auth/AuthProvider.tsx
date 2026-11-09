import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthService, Session } from './types';
import type { SimulationController } from './mockAuth';

interface AuthContextValue { service: AuthService; session: Session | null; simulation: SimulationController | null }
const AuthContext = createContext<AuthContextValue | null>(null);

/** Provides the auth service and the current session. `simulation` is only passed in the preview. */
export function AuthProvider({ service, simulation = null, children }: { service: AuthService; simulation?: SimulationController | null; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => service.getSession());
  useEffect(() => service.onChange(setSession), [service]);
  return <AuthContext.Provider value={{ service, session, simulation }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Re-renders when the simulation changes (scenario, call count). */
export function useSimulation(): SimulationController | null {
  const { simulation } = useAuth();
  const [, force] = useState(0);
  useEffect(() => (simulation ? simulation.onChange(() => force((n) => n + 1)) : undefined), [simulation]);
  return simulation;
}
