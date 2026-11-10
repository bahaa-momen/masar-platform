import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Account, SupabaseAuth } from './supabaseAuth';

/** Gives product code (MFA gate, live admin store, preference sync) the Supabase side of the session. */
const Ctx = createContext<SupabaseAuth | null>(null);

export function ProductAuthProvider({ auth, children }: { auth: SupabaseAuth; children: ReactNode }) {
  return <Ctx.Provider value={auth}>{children}</Ctx.Provider>;
}

export function useProductAuth(): SupabaseAuth {
  const v = useContext(Ctx);
  if (!v) throw new Error('useProductAuth outside ProductAuthProvider');
  return v;
}

export function useAccount(): Account | null {
  const auth = useProductAuth();
  const [account, setAccount] = useState<Account | null>(() => auth.getAccount());
  useEffect(() => auth.onAccount(setAccount), [auth]);
  return account;
}
