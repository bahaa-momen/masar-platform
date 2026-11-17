import type { MouseEvent, ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon } from '../icons/Icon';
import { AppLink } from '../navigation';
import { PublicHeader } from './PublicHeader';
import { PublicFooter } from './PublicFooter';
import type { RouteName } from '../../config/routes';
import { isTestSite, useProductMode } from '../../lib/productMode';

/**
 * Shell for every public page: preview banner, skip link, header, main, footer.
 * `restricted` (suspended / locked accounts, D-04b) removes every navigation link,
 * public-page link and extra setting: only the logo, the page content and the
 * rights line remain. Language and appearance live on the status page itself.
 */
export function PublicLayout({ current, children, restricted = false }: { current: RouteName | 'notFound'; children: ReactNode; restricted?: boolean }) {
  const { t } = useApp();
  const product = useProductMode(); // Phase 2: test-deployment banner, no link to the preview's gallery
  // 2026-11-17 (owner): in the product the banner shows on the test site only, never in production
  const banner = !product || isTestSite(typeof window === 'undefined' ? '' : window.location.hostname);
  return (
    <div className="pub" data-mode={product ? 'product' : undefined}>
      <a className="skip-link" href="#main" onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('app.skip')}</a>
      {banner && (
        <p className="pub-banner" role="note">
          <Icon name="info" size={16} />
          <span>{t(product ? 'product.banner' : 'public.banner')}</span>
          {!restricted && !product && <AppLink to="design-system">{t('public.bannerLink')}</AppLink>}
        </p>
      )}
      <PublicHeader current={current} restricted={restricted} />
      <main id="main" className="pub-main" tabIndex={-1}>{children}</main>
      <PublicFooter restricted={restricted} />
    </div>
  );
}
