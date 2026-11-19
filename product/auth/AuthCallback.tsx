import { brand } from '../../src/config/brand';
import { useEffect, useState } from 'react';
import { AppProvider, useApp } from '../../src/i18n/I18nProvider';
import { productStore } from '../i18n/store';
import { ErrorState, Spinner } from '../../src/components/states';
import { browserClient } from '../supabase/client';
import { isConfigured } from '../supabase/config';
import { LogoMark } from '../../src/components/brand/Logo';
import { ProductModeContext } from '../../src/lib/productMode';
import './auth-stage.css';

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

  // Owner's authentication brief (2026-11-17): the e-mail link landing in the same card style
  return (
    <main id="main" className="auth-callback" data-testid="auth-callback" data-state={failed ? 'failed' : 'working'}>
      <div className="auth-callback__card">
        <span className="auth-callback__mark"><ProductModeContext.Provider value><LogoMark size={44} /></ProductModeContext.Provider></span>
        {failed
          ? (
            <div className="auth-form">
              <ErrorState title={t('product.callback.failedTitle')} description={t('product.callback.failed')} />
              <p className="auth-callback__links"><a href="/#login">{t('auth.account.toLogin')}</a> · <a href="/#forgot-password">{t('auth.login.forgot')}</a></p>
            </div>
          )
          : <Spinner label={t('product.callback.working')} />}
      </div>
    </main>
  );
}

export function AuthCallback() {
  return <AppProvider brandNames={brand.product.name} store={productStore}><Inner /></AppProvider>;
}
