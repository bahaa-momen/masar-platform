import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { AuthProvider } from '../../src/services/auth';
import type { AuthService, Session } from '../../src/services/auth';
import { Button } from '../../src/components/ui';
import { formatTime } from '../../src/lib/format';
import { ProductAuthProvider, useProductAuth } from '../auth/ProductAuth';
import type { SupabaseAuth } from '../auth/supabaseAuth';
import { setClientOverride } from '../supabase/client';
import { ProductStudentApp } from '../student/ProductStudentApp';
import { readonlyClient } from './readonlyClient';
import { endViewAs, useViewAs, viewAsExpired } from './state';
import type { ViewAs } from './state';
import './viewas.css';

/**
 * Phase 12C (Q-127 a) — the student's own pages, with her data, for the owner, read only. The pages are the real
 * ones; what they see is a session of the student whose subscription is in its read-only days (so every button
 * that would change something is off, as the student herself sees them then), and a client that can only read
 * the rows of the owner's access window (product/viewas/readonlyClient.ts). A banner says whose account this is
 * and until when; the view ends by itself when the window does.
 */
const V = 'product.student.viewAs';

function sessionOf(v: ViewAs): Session {
  return {
    user: { id: v.studentId, fullName: v.name, email: v.email, phone: null },
    accountStatus: 'active',
    suspensionReason: null,
    // just ended: the student's read-only days (accessFor gives "readOnly")
    subscriptionExpiresAt: new Date(Date.now() - 60000).toISOString(),
  };
}

function Inside({ v }: { v: ViewAs }) {
  const { t, fmt } = useApp();
  const real = useProductAuth();
  // The read-only client is in place before any page of the student asks for data.
  const [client] = useState(() => { const c = readonlyClient(v, real.client); setClientOverride(c); return c; });
  useEffect(() => () => setClientOverride(null), []);
  const auth = useMemo<SupabaseAuth>(() => {
    const session = sessionOf(v);
    const no = async () => { throw new Error('read_only'); };
    const service: AuthService = {
      getSession: () => session,
      onChange: () => () => {},
      signIn: no, signUp: no, requestPasswordReset: no,
      signOut: async () => { endViewAs(); },
      updatePassword: no,
    };
    const account = { userId: v.studentId, access: 'read_only' as const, staffRole: null, aal2: false, permissions: [] };
    return { service, ready: Promise.resolve(), getAccount: () => account, onAccount: () => () => {}, refresh: async () => {}, client };
  }, [v, client]);
  useEffect(() => {
    const id = window.setInterval(() => { if (viewAsExpired(v)) endViewAs(); }, 15000);
    return () => window.clearInterval(id);
  }, [v]);
  return (
    <AuthProvider service={auth.service}>
      <ProductAuthProvider auth={auth}>
        <div className="pr-viewas" role="status" data-testid="view-as-banner">
          <p className="pr-viewas__text">
            <strong>{t(`${V}.banner`, { name: v.name })}</strong>{' '}
            <span>{t(`${V}.until`, { time: formatTime(new Date(v.expiresAt), fmt) })}</span>
          </p>
          <Button variant="secondary" size="sm" icon="x" onClick={() => endViewAs()} data-testid="view-as-exit">{t(`${V}.exit`)}</Button>
        </div>
        <ProductStudentApp />
      </ProductAuthProvider>
    </AuthProvider>
  );
}

export function ViewAsApp() {
  const { t } = useApp();
  const v = useViewAs();
  if (!v || viewAsExpired(v)) {
    return (
      <main id="main" className="pr-viewas-ended" tabIndex={-1} data-testid="view-as-ended">
        <h1 id="page-title" tabIndex={-1}>{t(`${V}.ended`)}</h1>
        <p>{t(`${V}.endedDesc`)}</p>
        <Button variant="primary" onClick={() => endViewAs()}>{t(`${V}.back`)}</Button>
      </main>
    );
  }
  return <Inside v={v} />;
}
