import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { LogoMark } from '../../src/components/brand/Logo';
import { useOnline } from './pwa';
import { initOffline, useOffline } from '../offline/offline';
import './pwa.css';

/**
 * Phase 11A — "no connection", said honestly:
 *  * opened without a connection → a page of its own (the interface files are kept by the worker, the
 *    student's data is not: nothing can be shown or saved yet);
 *  * the connection drops while working → a bar on top; the page stays, so nothing typed is lost.
 * Phase 11B lets a device that chose "work offline" through instead.
 */
function OfflinePage() {
  const { t, brandName } = useApp();
  return (
    <main id="main" className="pwa-offline-page" data-testid="offline-page">
      <LogoMark size={56} />
      <h1 id="page-title" tabIndex={-1}>{t('product.pwa.offline.title')}</h1>
      <p>{t('product.pwa.offline.desc', { name: brandName })}</p>
      <ul>
        {(['saved', 'needs'] as const).map((k) => <li key={k}><Icon name="info" size={16} /> <span>{t(`product.pwa.offline.${k}`)}</span></li>)}
      </ul>
      <Button variant="primary" onClick={() => window.location.reload()} data-testid="offline-retry">{t('product.pwa.offline.retry')}</Button>
    </main>
  );
}

export function OfflineBar() {
  const { t } = useApp();
  return (
    <p className="pwa-offline-bar" role="status" data-testid="offline-bar">
      <Icon name="alert" size={16} />
      <span><strong>{t('product.pwa.bar.title')}</strong> {t('product.pwa.bar.desc')}</span>
    </p>
  );
}

/**
 * `startedOffline` is decided once, when the product starts (ProductRoot).
 * Phase 11B: a device where the student turned offline work on is let through even when it starts
 * with no connection — the pages then show the copy kept on that device, and the student app's own
 * strip says so (so the general bar is not shown twice).
 */
export function OfflineGate({ startedOffline, children }: { startedOffline: boolean; children: ReactNode }) {
  const online = useOnline();
  const [device, setDevice] = useState<boolean | null>(null);
  const { state: live } = useOffline();
  useEffect(() => { let on = true; void initOffline().then((v) => { if (on) setDevice(v); }); return () => { on = false; }; }, []);
  if (startedOffline && device !== true) return device === null ? null : <OfflinePage />;
  // the same two slots on every render, so the app is never remounted when the device check answers
  return <>{!online && !live.enabled && <OfflineBar />}{children}</>;
}
