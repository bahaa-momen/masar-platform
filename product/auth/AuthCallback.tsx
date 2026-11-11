import { useEffect, useState } from 'react';
import { AppProvider, useApp } from '../../src/i18n/I18nProvider';
import { productStore } from '../i18n/store';
import { ErrorState, Spinner } from '../../src/components/states';
import { browserClient } from '../supabase/client';
import { isConfigured } from '../supabase/config';

/**
 * Landing point of every e-mail link (confirm sign-up, reset password, invitation).
 *  - PKCE links (?code=…) are exchanged by the Supabase client automatically.
 *  - Invitation links carry the session in the fragment (#access_token=…): set it explicitly.
 * Then go to the page named by ?next= (only a short allow-list, never an outside address).
 */
const NEXT = new Set(['account', 'reset-password', 'admin']);

function Inner() {
  const { t } = useApp();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isConfigured) { setFailed(true); return; }
    const url = new URL(window.location.href);
    const nextParam = url.searchParams.get('next') ?? 'account';
    const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
    const type = fragment.get('type');
    const next = type === 'invite' || type === 'recovery' ? 'reset-password' : NEXT.has(nextParam) ? nextParam : 'account';
    const errored = url.searchParams.get('error') || fragment.get('error');
    if (errored) { setFailed(true); return; }

    void (async () => {
      const sb = browserClient();
      const access = fragment.get('access_token');
      const refresh = fragment.get('refresh_token');
      if (access && refresh) {
        const { error } = await sb.auth.setSession({ access_token: access, refresh_token: refresh });
        if (error) { setFailed(true); return; }
      }
      // getSession() waits for the client's own handling of ?code= (PKCE exchange).
      const { data } = await sb.auth.getSession();
      if (!data.session) {
        // The e-mail address is confirmed by the link itself even when the session cannot be
        // created here (e.g. the link was opened in another browser): ask the user to log in.
        window.location.replace(next === 'reset-password' ? '/#forgot-password' : '/#login');
        return;
      }
      window.location.replace(`/#${next}`);
    })();
  }, []);

  return (
    <main id="main" className="pub-container" style={{ paddingBlock: 'var(--space-9)' }}>
      {failed
        ? (
          <div className="auth-form">
            <ErrorState title={t('product.callback.failedTitle')} description={t('product.callback.failed')} />
            <p><a href="/#login">{t('auth.account.toLogin')}</a> · <a href="/#forgot-password">{t('auth.login.forgot')}</a></p>
          </div>
        )
        : <Spinner label={t('product.callback.working')} />}
    </main>
  );
}

export function AuthCallback() {
  return <AppProvider store={productStore}><Inner /></AppProvider>;
}
