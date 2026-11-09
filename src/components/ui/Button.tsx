import { useEffect, useId } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { Icon, type IconName } from '../icons/Icon';
import { Spinner } from '../states/Spinner';
import { cx } from '../../lib/cx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  icon?: IconName;
  iconEnd?: IconName;
  /** Shows a spinner and blocks clicks (prevents duplicate submissions). */
  loading?: boolean;
  /** Required whenever the button is unavailable: the reason is shown and announced. */
  disabledReason?: string;
  fullWidth?: boolean;
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Unavailable buttons use aria-disabled (not `disabled`) so keyboard and
 * screen-reader users can still reach them and hear *why* they are unavailable.
 */
export function Button({
  variant = 'secondary', size = 'md', icon, iconEnd, loading = false, disabledReason, fullWidth,
  className, children, type = 'button', onClick, ref, ...rest
}: ButtonProps) {
  const reasonId = useId();
  const unavailable = Boolean(disabledReason) || loading;

  useEffect(() => {
    if (!onClick && type !== 'submit' && !disabledReason) console.warn('[ui] Button has no action and no disabledReason:', typeof children === 'string' ? children : rest['aria-label']);
  }, [onClick, type, disabledReason, children, rest]);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (unavailable) { e.preventDefault(); return; }
    onClick?.(e);
  };

  return (
    <button
      ref={ref}
      type={type}
      className={cx('ui-btn', `ui-btn--${variant}`, size === 'sm' && 'ui-btn--sm', fullWidth && 'ui-btn--full', unavailable && 'is-unavailable', className)}
      aria-disabled={unavailable || undefined}
      aria-busy={loading || undefined}
      aria-describedby={disabledReason ? reasonId : undefined}
      title={disabledReason}
      onClick={handleClick}
      {...rest}
    >
      {loading ? <Spinner size={16} inline /> : icon && <Icon name={icon} size={size === 'sm' ? 16 : 18} />}
      {children && <span className="ui-btn__label">{children}</span>}
      {iconEnd && !loading && <Icon name={iconEnd} size={size === 'sm' ? 16 : 18} />}
      {disabledReason && <span id={reasonId} className="visually-hidden">{disabledReason}</span>}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon' | 'iconEnd'> {
  icon: IconName;
  /** Accessible name — required because the button has no visible text. */
  label: string;
  badge?: boolean;
}

export function IconButton({ icon, label, badge, className, variant = 'ghost', ...rest }: IconButtonProps) {
  return (
    <Button {...rest} variant={variant} className={cx('ui-icon-btn', className)} aria-label={label} title={rest.disabledReason ?? label} icon={icon}>
      {badge ? <span className="ui-icon-btn__dot" aria-hidden="true" /> : undefined}
    </Button>
  );
}
