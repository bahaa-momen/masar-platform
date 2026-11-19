import { useApp } from '../../i18n/I18nProvider';
import { useProductMode } from '../../lib/productMode';

/** Provisional mark (D-02): a path rising to a gold milestone. Not mirrored in RTL. */
export function LogoMark({ size = 36 }: { size?: number }) {
  // 2026-11-19 (owner): the product shows the approved app icon (public/icons, scripts/pwa-build.mjs); the
  // frozen Phase 1 preview keeps the provisional drawing below. Small sizes use the mark without the cap.
  if (useProductMode()) {
    const src = size <= 48 ? '/icons/mark-96.png?v=2' : '/icons/icon-192.png?v=2';
    return <img className="ui-logo-mark" src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} style={{ borderRadius: size <= 48 ? '24%' : '22.5%' }} />;
  }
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
        {showTagline && <span className="ui-logo__tagline">{t('app.tagline')}</span>}
      </span>
    </span>
  );
}
