import { useApp } from '../../i18n/I18nProvider';
import { Logo } from '../brand/Logo';
import { AppLink } from '../navigation';
import { DisplaySettings } from '../settings/DisplaySettings';
import { formatInteger } from '../../lib/format';
import type { HomeSection, RouteName } from '../../config/routes';
import { useProductMode } from '../../lib/productMode';

const LINKS: Array<{ to: RouteName | HomeSection; label: string }> = [
  { to: 'features', label: 'public.nav.features' },
  { to: 'subscribe', label: 'public.nav.subscribe' },
  { to: 'faq', label: 'public.nav.faq' },
  { to: 'privacy', label: 'public.footer.privacy' },
  { to: 'terms', label: 'public.footer.terms' },
  { to: 'design-system', label: 'public.footer.designSystem' },
];

export function PublicFooter({ restricted = false }: { restricted?: boolean }) {
  const { t, fmt, brandName } = useApp();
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
          <p className="pub-muted">{t(product ? 'product.footer.about' : 'public.footer.preview')}</p>
        </section>
        <nav className="pub-footer__links" aria-labelledby="ft-links">
          <h2 id="ft-links" className="pub-footer__h">{t('public.footer.links')}</h2>
          <ul>{LINKS.filter((l) => !product || l.to !== 'design-system').map((l) => <li key={l.to}><AppLink to={l.to}>{t(l.label)}</AppLink></li>)}</ul>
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
