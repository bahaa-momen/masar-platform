import type { ReactNode } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../../lib/cx';

interface StateProps { title: string; description?: string; action?: ReactNode; className?: string }

function StateBlock({ icon, tone, title, description, action, className, role }: StateProps & { icon: IconName; tone: string; role?: string }) {
  return (
    <div className={cx('ui-state', `ui-state--${tone}`, className)} role={role}>
      <span className="ui-state__icon"><Icon name={icon} size={24} /></span>
      <div className="ui-state__text">
        <p className="ui-state__title">{title}</p>
        {description && <p className="ui-state__desc">{description}</p>}
      </div>
      {action && <div className="ui-state__action">{action}</div>}
    </div>
  );
}

export const EmptyState = (p: StateProps & { icon?: IconName }) => <StateBlock {...p} icon={p.icon ?? 'folder'} tone="empty" />;
export const ErrorState = (p: StateProps) => <StateBlock {...p} icon="alert" tone="error" role="alert" />;
export const SuccessState = (p: StateProps) => <StateBlock {...p} icon="check" tone="success" role="status" />;
export const ForbiddenState = (p: StateProps) => <StateBlock {...p} icon="lock" tone="forbidden" />;

export type AccountBannerKind = 'expiring' | 'readonly' | 'locked' | 'pending' | 'suspended';
const BANNER: Record<AccountBannerKind, { tone: string; icon: IconName }> = {
  expiring: { tone: 'warning', icon: 'clock' },
  readonly: { tone: 'info', icon: 'eye' },
  locked: { tone: 'danger', icon: 'lock' },
  pending: { tone: 'info', icon: 'clock' },
  suspended: { tone: 'danger', icon: 'shield' },
};

/**
 * Account status banners. Subscription kinds follow decision D-04 (final):
 * ends soon → read-only for 72 h (export allowed) → no academic access until renewal.
 * Expiry never deletes data. "pending" and "suspended" are account states (D-03, admin action).
 */
export function AccountStatusBanner({ kind, title, description, actions }: { kind: AccountBannerKind; title: string; description: ReactNode; actions?: ReactNode }) {
  const b = BANNER[kind];
  return (
    <div className={cx('ui-banner', `ui-banner--${b.tone}`)} role="status" data-kind={kind}>
      <Icon name={b.icon} size={22} />
      <div className="ui-banner__text">
        <p className="ui-banner__title">{title}</p>
        <div className="ui-banner__desc">{description}</div>
      </div>
      {actions && <div className="ui-banner__actions">{actions}</div>}
    </div>
  );
}

/** Marks a section that is not built yet. Never shows fake controls. */
export function PlannedNotice({ title, description }: { title: string; description: string }) {
  return (
    <div className="ui-notice ui-notice--planned">
      <Icon name="map" size={18} />
      <div><p className="ui-notice__title">{title}</p><p className="ui-notice__desc">{description}</p></div>
    </div>
  );
}

/** Marks behaviour that is simulated in a preview. */
export function SimulatedNotice({ title, description }: { title: string; description: string }) {
  return (
    <div className="ui-notice ui-notice--simulated">
      <Icon name="info" size={18} />
      <div><p className="ui-notice__title">{title}</p><p className="ui-notice__desc">{description}</p></div>
    </div>
  );
}
