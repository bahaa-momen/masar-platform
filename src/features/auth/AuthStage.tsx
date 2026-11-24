import { createContext, useContext } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon } from '../../components/icons/Icon';
import type { IconName } from '../../components/icons/Icon';
import { LogoMark } from '../../components/brand/Logo';
import { AppLink } from '../../components/navigation';
import { formatNumber } from '../../lib/format';

/**
 * Owner's authentication brief (2026-11-17): the product's sign-in, sign-up and password pages.
 * Two panels on a wide screen — the platform's identity (brand panel) and the form card — and one
 * column on a phone (a slim brand strip above the card). Rendered only in the product (AuthShell
 * `stage`), so the Phase 1 preview keeps its approved pages (G-1). The page title stays the h1 with
 * id "page-title"; the form, its fields, rules, errors and links are the pages' own, unchanged.
 */
const POINTS: Array<{ icon: IconName; key: string }> = [
  { icon: 'calendar', key: 'p1' },
  { icon: 'shield', key: 'p2' },
  { icon: 'grad', key: 'p3' },
];

/** Pricing C (Q-120): the product passes its launch price announcement, shown above the sign-in / sign-up card. */
export const AuthStageExtraContext = createContext<ComponentType | null>(null);

/** 13H: the product passes a contact line shown under the card on every sign-in / sign-up / reset page. */
export const AuthStageHelpContext = createContext<ComponentType | null>(null);

export function AuthStage({ title, lead, footer, offer = false, children }: { title: string; lead?: string; footer?: ReactNode; offer?: boolean; children: ReactNode }) {
  const { t, brandName } = useApp();
  const Extra = useContext(AuthStageExtraContext);
  const Help = useContext(AuthStageHelpContext);
  return (
    <div className="pub-page auth-page auth-stage" data-testid="auth-stage">
      <div className="pub-container auth-stage__wrap">
        <aside className="auth-stage__brand" aria-labelledby="auth-stage-brand">
          <AppLink to="home" className="auth-stage__mark" aria-label={t('public.nav.home')}><LogoMark size={44} /></AppLink>
          <p id="auth-stage-brand" className="auth-stage__name">{brandName}</p>
          <p className="auth-stage__tagline">{t('auth.stage.tagline')}</p>
          <ul className="auth-stage__points">
            {POINTS.map((p) => (
              <li key={p.key}><span className="auth-stage__icon" aria-hidden="true"><Icon name={p.icon} size={18} /></span>{t(`auth.stage.${p.key}`)}</li>
            ))}
          </ul>
        </aside>
        <div className="auth-stage__main">
          {offer && Extra && <Extra />}
          <div className="auth-stage__card">
            <div className="auth-head">
              <h1 id="page-title" tabIndex={-1}>{title}</h1>
              {lead && <p className="pub-lead">{lead}</p>}
            </div>
            <div className="auth-body">{children}</div>
          </div>
          {footer && <div className="auth-foot auth-stage__foot">{footer}</div>}
          {Help && <Help />}
        </div>
      </div>
    </div>
  );
}

/** Live password guidance (owner's brief §5): the same two rules the form checks (rules.minLength + rules.password). */
export function PasswordHints({ value, min }: { value: string; min: number }) {
  const { t, fmt } = useApp();
  const items = [
    { key: 'length', ok: value.length >= min, vars: { n: formatNumber(min, fmt) } },
    { key: 'letter', ok: /[A-Za-z\u0600-\u06FF]/.test(value) },
    { key: 'digit', ok: /\d/.test(value) },
  ];
  return (
    <ul className="auth-hints" aria-live="polite" data-testid="password-hints">
      {items.map((i) => (
        <li key={i.key} className={i.ok ? 'is-ok' : undefined} data-ok={i.ok}>
          <Icon name={i.ok ? 'check' : 'info'} size={14} />
          <span>{t(`auth.stage.hint.${i.key}`, i.vars)}</span>
          <span className="visually-hidden">{t(i.ok ? 'auth.stage.hint.met' : 'auth.stage.hint.notMet')}</span>
        </li>
      ))}
    </ul>
  );
}
