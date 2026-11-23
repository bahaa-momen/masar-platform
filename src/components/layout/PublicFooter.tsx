import { useApp } from '../../i18n/I18nProvider';
import { Logo } from '../brand/Logo';
import { AppLink } from '../navigation';
import { DisplaySettings } from '../settings/DisplaySettings';
import { formatInteger } from '../../lib/format';
import type { HomeSection, RouteName } from '../../config/routes';
import { useProductMode } from '../../lib/productMode';
import { brand } from '../../config/brand';

const LINKS: Array<{ to: RouteName | HomeSection; label: string }> = [
  { to: 'features', label: 'public.nav.features' },
  { to: 'subscribe', label: 'public.nav.subscribe' },
  { to: 'faq', label: 'public.nav.faq' },
  { to: 'privacy', label: 'public.footer.privacy' },
  { to: 'terms', label: 'public.footer.terms' },
  { to: 'design-system', label: 'public.footer.designSystem' },
];

/** The product's footer links (public website, 2026-11-17). The preview keeps LINKS (G-1). */
const PRODUCT_LINKS: Array<{ to: RouteName | HomeSection; label: string }> = [
  { to: 'features', label: 'product.landing.nav.features' },
  { to: 'tour', label: 'product.landing.nav.tour' },
  { to: 'pricing-info', label: 'product.landing.nav.pricing' },
  { to: 'faq', label: 'product.landing.nav.faq' },
  { to: 'contact', label: 'product.landing.nav.contact' },
  { to: 'subscribe', label: 'public.nav.subscribe' },
  // Phase 13C (Q-139 amended): the terms and the privacy policy open from the sign-up consent box only
];

export function PublicFooter({ restricted = false }: { restricted?: boolean }) {
  const { t, fmt, brandName, settings } = useApp();
  const product = useProductMode(); // Phase 2: the design-system gallery stays in the preview
  const rights = <p className="pub-footer__rights">{t('public.footer.rights', { year: formatInteger(new Date().getFullYear(), fmt), name: brandName })}</p>;
  // Suspended / locked accounts: no links and no extra display settings (D-04b).
  if (restricted) return <footer className="pub-footer pub-footer--restricted">{rights}</footer>;
  return (
    <footer className="pub-footer">
      <div className="pub-footer__inner">
        <section className="pub-footer__brand" aria-labelledby="ft-platform">
          <h2 id="ft-platform" className="visually-hidden">{t('public.footer.platform')}</h2>
          <Logo size={36} />
          {product && <p className="pub-footer__tagline" data-testid="footer-tagline">{brand.product.tagline[settings.language === 'en' ? 'en' : 'ar']} · {brand.product.description[settings.language === 'en' ? 'en' : 'ar']}</p>}
          <p className="pub-muted">{t(product ? 'product.footer.about' : 'public.footer.preview')}</p>
          {product && <p className="pub-footer__made" data-testid="footer-made">{t('product.footer.madeIn')}</p>}
        </section>
        <nav className="pub-footer__links" aria-labelledby="ft-links">
          <h2 id="ft-links" className="pub-footer__h">{t('public.footer.links')}</h2>
          <ul>{(product ? PRODUCT_LINKS : LINKS).map((l) => <li key={l.to}><AppLink to={l.to}>{t(l.label)}</AppLink></li>)}</ul>
        </nav>
        <section className="pub-footer__settings" aria-labelledby="ft-display">
          <h2 id="ft-display" className="pub-footer__h">{t('public.footer.display')}</h2>
          <DisplaySettings compact showAccent={false} />
        </section>
      </div>
      {rights}
    </footer>
  );
}
