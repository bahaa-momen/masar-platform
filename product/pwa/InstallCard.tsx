import { useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import { askInstall, useInstallWay } from './pwa';
import './pwa.css';

/**
 * Phase 11A — "install the app" (settings). It offers only what this browser can really do:
 * the browser's own dialog where there is one, the Share-menu steps on iPhone/iPad, and otherwise
 * says plainly where the browser keeps its install command, if it has one.
 */
export function InstallCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 } = {}) {
  const { t, brandName } = useApp();
  const way = useInstallWay();
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);

  const install = async () => {
    setBusy(true);
    try { setDeclined((await askInstall()) === 'dismissed'); } finally { setBusy(false); }
  };

  return (
    <Card title={t('product.pwa.install.title')} headingLevel={headingLevel}>
      <div className="st-stack" data-testid="install-card" data-way={way}>
        {way === 'installed' ? (
          <p className="pwa-installed" role="status"><Icon name="check" size={18} /> <span>{t('product.pwa.install.installed')}</span></p>
        ) : (
          <>
            <p className="st-small st-muted">{t('product.pwa.install.desc', { name: brandName })}</p>
            {way === 'prompt' && (
              <div><Button variant="primary" icon="download" loading={busy} onClick={install} data-testid="install-button">{t('product.pwa.install.button')}</Button></div>
            )}
            {way === 'ios' && (
              <>
                <p className="st-small">{t('product.pwa.install.iosIntro')}</p>
                <ol className="pwa-steps st-small" data-testid="install-ios-steps">
                  {(['s1', 's2', 's3'] as const).map((k) => <li key={k}>{t(`product.pwa.install.ios.${k}`)}</li>)}
                </ol>
              </>
            )}
            {way === 'iosOther' && <p className="st-small" data-testid="install-ios-other">{t('product.pwa.install.iosOther')}</p>}
            {way === 'manual' && <p className="st-small" data-testid="install-manual">{t('product.pwa.install.manual')}</p>}
            {declined && <p className="st-small st-muted" role="status">{t('product.pwa.install.declined')}</p>}
          </>
        )}
        <p className="st-small st-muted">{t('product.pwa.install.note')}</p>
      </div>
    </Card>
  );
}
