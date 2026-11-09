import { useApp } from '../../i18n/I18nProvider';
import { cx } from '../../lib/cx';

/** Inline spinners are decorative (the button announces aria-busy); standalone ones announce "loading". */
export function Spinner({ size = 20, inline = false, label }: { size?: number; inline?: boolean; label?: string }) {
  const { t } = useApp();
  const ring = <span className="ui-spinner" style={{ inlineSize: size, blockSize: size }} aria-hidden="true" />;
  if (inline) return ring;
  return (
    <span className={cx('ui-spinner-wrap')} role="status">
      {ring}
      <span className="ui-spinner-wrap__label">{label ?? t('ui.loading')}</span>
    </span>
  );
}

export function Skeleton({ lines = 3, label }: { lines?: number; label: string }) {
  return (
    <div className="ui-skeleton" role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => <span key={i} className="ui-skeleton__line" style={{ inlineSize: `${100 - i * 18}%` }} />)}
    </div>
  );
}
