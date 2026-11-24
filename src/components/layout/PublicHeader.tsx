import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ComponentType, KeyboardEvent } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Logo, LogoMark } from '../brand/Logo';
import { IconButton } from '../ui';
import { AppLink, ButtonLink } from '../navigation';
import type { HomeSection, RouteName } from '../../config/routes';
import { useProductMode } from '../../lib/productMode';
import { useAuth } from '../../services/auth';

const NAV: Array<{ to: RouteName | HomeSection; key: string }> = [
  { to: 'features', key: 'features' },
  { to: 'tour', key: 'tour' },
  { to: 'subscribe', key: 'subscribe' },
  { to: 'faq', key: 'faq' },
];
/** The product's public website (W-*, 2026-11-17): features, tour, pricing, FAQ, contact. The preview keeps NAV (G-1). */
const PRODUCT_NAV: Array<{ to: RouteName | HomeSection; key: string }> = [
  { to: 'features', key: 'features' },
  { to: 'tour', key: 'tour' },
  { to: 'pricing-info', key: 'pricing' },
  { to: 'faq', key: 'faq' },
  { to: 'contact', key: 'contact' },
];

/** 13H: the product passes a contact button for the header tools; the preview passes none (G-1). */
export const PublicHeaderExtraContext = createContext<ComponentType | null>(null);

/** Public site header: logo, primary nav, language + theme toggles, auth entry points. Collapses to a disclosure menu on small screens. */
export function PublicHeader({ current, restricted = false }: { current: RouteName | 'notFound'; restricted?: boolean }) {
  const { t, settings, update, resolvedTheme, brandName } = useApp();
  const product = useProductMode();
  const Extra = useContext(PublicHeaderExtraContext);
  // Phase 2 (axe, WCAG 2.5.3 label in name): in the product the accessible name starts with the visible text.
  // The preview keeps the approved Phase 1 DOM (G-1).
  const { session } = useAuth();
  // Phase 2 (1C note): while signed in, the header offers the account instead of log in / sign up.
  const signedIn = product && Boolean(session);
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const toggle = useRef<HTMLButtonElement | null>(null);

  useEffect(() => { setOpen(false); }, [current]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onHash = () => setOpen(false);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [open]);

  const closeAndReturn = () => { setOpen(false); toggle.current?.focus(); };
  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === 'Escape') { e.preventDefault(); closeAndReturn(); } };

  const otherLang = settings.language === 'ar' ? 'en' : 'ar';
  const navLinks = (cls: string) => (product ? PRODUCT_NAV : NAV).map((n) => (
    <li key={n.key}><AppLink to={n.to} className={cls} current={current === n.to}>{t(product ? `product.landing.nav.${n.key}` : `public.nav.${n.key}`)}</AppLink></li>
  ));

  if (restricted) {
    // Suspended / locked accounts: brand only — no links, menus or extra controls.
    return (
      <header className="pub-header pub-header--restricted">
        <div className="pub-header__inner">
          <span className="pub-header__logo"><Logo size={38} /></span>
        </div>
      </header>
    );
  }

  return (
    <header className="pub-header">
      <div className="pub-header__inner">
        <AppLink to="home" className="pub-header__logo" aria-label={product ? `${brandName} ${t('app.tagline')} — ${t('public.nav.home')}` : t('public.nav.home')}>{product ? (
          <span className="ui-logo">
            <LogoMark size={38} />
            <span className="ui-logo__text">
              <span className="ui-logo__name">{brandName}</span>{' '}
              <span className="ui-logo__tagline">{t('app.tagline')}</span>
            </span>
          </span>
        ) : <Logo size={38} />}</AppLink>
        <nav className="pub-header__nav" aria-label={t('public.nav.label')}>
          <ul>{navLinks('pub-header__link')}</ul>
        </nav>
        <div className="pub-header__tools">
          <button
            type="button"
            className="pub-lang"
            lang={otherLang}
            aria-label={product ? `${t('public.header.langSwitch')} — ${t('public.header.langSwitchLabel')}` : t('public.header.langSwitchLabel')}
            onClick={() => update({ language: otherLang })}
          >
            {t('public.header.langSwitch')}
          </button>
          <IconButton
            icon={resolvedTheme === 'dark' ? 'sun' : 'moon'}
            label={resolvedTheme === 'dark' ? t('public.header.toLight') : t('public.header.toDark')}
            onClick={() => update({ themeMode: resolvedTheme === 'dark' ? 'light' : 'dark' })}
          />
          {Extra && <Extra />}
          {signedIn
            ? <ButtonLink to="account" variant="primary" className="pub-header__auth">{t('product.header.account')}</ButtonLink>
            : <>
              <ButtonLink to="login" variant="ghost" className="pub-header__auth">{t('public.header.login')}</ButtonLink>
              <ButtonLink to="register" variant="primary" className="pub-header__auth">{t('public.header.register')}</ButtonLink>
            </>}
          <IconButton
            ref={toggle}
            className="pub-header__menu-btn"
            icon={open ? 'x' : 'menu'}
            label={open ? t('public.header.closeMenu') : t('public.header.openMenu')}
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((o) => !o)}
          />
        </div>
      </div>
      <div id={menuId} ref={panel} className="pub-header__panel" hidden={!open} onKeyDown={onPanelKey}>
        <nav aria-label={t('public.nav.label')}>
          <ul>{navLinks('pub-header__panel-link')}</ul>
        </nav>
        <div className="pub-header__panel-auth">
          {signedIn
            ? <ButtonLink to="account" variant="primary" fullWidth>{t('product.header.account')}</ButtonLink>
            : <>
              <ButtonLink to="login" fullWidth>{t('public.header.login')}</ButtonLink>
              <ButtonLink to="register" variant="primary" fullWidth>{t('public.header.register')}</ButtonLink>
            </>}
        </div>
      </div>
    </header>
  );
}
