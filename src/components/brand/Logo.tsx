import { useApp } from '../../i18n/I18nProvider';

/** Provisional mark (D-02): a path rising to a gold milestone. Not mirrored in RTL. */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg className="ui-logo-mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect width="40" height="40" rx="11" style={{ fill: 'var(--color-brand)' }} />
      <path d="M10 29c4 0 5-6 9-6s5 4 9 0 2-9 2-9" fill="none" strokeWidth="3" strokeLinecap="round" style={{ stroke: 'var(--color-on-brand)' }} />
      <circle cx="30" cy="12" r="4" strokeWidth="1.5" style={{ fill: 'var(--color-gold)', stroke: 'var(--color-brand)' }} />
    </svg>
  );
}

export function Logo({ size = 36, showTagline = true }: { size?: number; showTagline?: boolean }) {
  const { brandName, t } = useApp();
  return (
    <span className="ui-logo">
      <LogoMark size={size} />
      <span className="ui-logo__text">
        <span className="ui-logo__name">{brandName}</span>
        {showTagline && ' '}
        {showTagline && <span className="ui-logo__tagline">{t('app.tagline')}</span>}
      </span>
    </span>
  );
}
