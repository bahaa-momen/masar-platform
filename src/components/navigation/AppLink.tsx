import type { HTMLAttributes, ReactNode } from 'react';
import { hrefFor, type HomeSection, type RouteName } from '../../config/routes';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../../lib/cx';

/**
 * Internal link by route name. Swap the inside for next/link in Phase 2;
 * call sites stay the same.
 */
export interface AppLinkProps extends HTMLAttributes<HTMLAnchorElement> {
  to: RouteName | HomeSection;
  children: ReactNode;
  current?: boolean;
}

export function AppLink({ to, children, current, className, ...rest }: AppLinkProps) {
  return (
    <a href={hrefFor(to)} className={className} aria-current={current ? 'page' : undefined} {...rest}>
      {children}
    </a>
  );
}

/** A link that looks like a button (navigation, not an action). */
export function ButtonLink({ to, children, variant = 'secondary', size = 'md', icon, iconEnd, fullWidth, className, ...rest }: AppLinkProps & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'gold'; size?: 'sm' | 'md'; icon?: IconName; iconEnd?: IconName; fullWidth?: boolean;
}) {
  return (
    <AppLink to={to} className={cx('ui-btn', `ui-btn--${variant}`, size === 'sm' && 'ui-btn--sm', fullWidth && 'ui-btn--full', 'ui-btn-link', className)} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      <span className="ui-btn__label">{children}</span>
      {iconEnd && <Icon name={iconEnd} size={size === 'sm' ? 16 : 18} />}
    </AppLink>
  );
}
