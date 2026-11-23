import { brand } from '../src/config/brand';
import { useEffect, useMemo, useState } from 'react';
import { AppProvider, useApp } from '../src/i18n/I18nProvider';
import { ToastProvider } from '../src/components/ui';
import { AuthProvider } from '../src/services/auth';
import { ErrorState } from '../src/components/states';
import { browserClient } from './supabase/client';
import { isConfigured } from './supabase/config';
import { createSupabaseAuth, type SupabaseAuth } from './auth/supabaseAuth';
import { ProductAuthProvider } from './auth/ProductAuth';
import { PrefsSyncProvider } from './student/PrefsSync';
import { ProductApp } from './ProductApp';
import { PRODUCT_TEXT_ALIASES } from './textAliases';
import { ProductModeContext } from '../src/lib/productMode';
import { productStore } from './i18n/store';
import { OfflineGate } from './pwa/Offline';
import { usePwaStart } from './pwa/pwa';
import { installErrorLog } from './errors';

/** Language at the moment of sign-up (stored with the new account). */
let currentLanguage: 'ar' | 'en' = 'ar';
function LanguageProbe() {
  const { settings } = useApp();
  currentLanguage = settings.language;
  return null;
}

function NotConfigured() {
  const { t } = useApp();
  return (
    <main id="main" className="pub-container" style={{ paddingBlock: 'var(--space-9)' }}>
      <ErrorState title={t('product.config.title')} description={t('product.config.desc')} />
    </main>
  );
}

function Ready({ auth }: { auth: SupabaseAuth }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { void auth.ready.then(() => setReady(true)); }, [auth]);
  if (!ready) return null;
  return (
    <ProductAuthProvider auth={auth}>
      <AuthProvider service={auth.service}>
        <ToastProvider>
          <PrefsSyncProvider>
            <ProductApp />
          </PrefsSyncProvider>
        </ToastProvider>
      </AuthProvider>
    </ProductAuthProvider>
  );
}

function Inner() {
  const auth = useMemo(() => (isConfigured
    ? createSupabaseAuth(browserClient(), { origin: () => window.location.origin, language: () => currentLanguage })
    : null), []);
  return (
    <>
      <LanguageProbe />
      {auth ? <Ready auth={auth} /> : <NotConfigured />}
    </>
  );
}

/** The real product (Phase 2): Supabase Auth + database, no simulation anywhere. */
export function ProductRoot() {
  // Phase 11A: the installable app. Opened with no connection → the honest "no connection" page
  // (decided once, at start); a connection lost later only adds a bar above the page.
  usePwaStart();
  // Phase 13E (Q-140 a): unexpected errors leave one short, anonymous-content line for the owner.
  useEffect(() => { if (isConfigured) installErrorLog(browserClient as unknown as Parameters<typeof installErrorLog>[0]); }, []);
  const [startedOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  return (
    <ProductModeContext.Provider value>
      <AppProvider brandNames={brand.product.name} store={productStore} aliases={PRODUCT_TEXT_ALIASES}>
        <OfflineGate startedOffline={startedOffline}><Inner /></OfflineGate>
      </AppProvider>
    </ProductModeContext.Provider>
  );
}
