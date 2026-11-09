import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  accentColor?: 'brand' | 'gold' | 'none';
  children?: ReactNode;
  headingLevel?: 2 | 3;
}

export function Card({ title, meta, actions, accentColor = 'none', children, className, headingLevel = 3, ...rest }: CardProps) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={cx('ui-card', accentColor !== 'none' && `ui-card--${accentColor}`, className)} {...rest}>
      {(title || actions) && (
        <header className="ui-card__head">
          <div className="ui-card__titles">
            {title && <H className="ui-card__title">{title}</H>}
            {meta && <p className="ui-card__meta">{meta}</p>}
          </div>
          {actions && <div className="ui-card__actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'gold';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('ui-badge', `ui-badge--${tone}`)}>{children}</span>;
}

export function Stat({ label, value, explanation }: { label: string; value: ReactNode; explanation?: string }) {
  return (
    <div className="ui-stat">
      <span className="ui-stat__value num">{value}</span>
      <span className="ui-stat__label">{label}</span>
      {explanation && <span className="ui-stat__explain">{explanation}</span>}
    </div>
  );
}

export function Progress({ value, label, valueText, tone = 'brand' }: { value: number; label: string; valueText?: string; tone?: 'brand' | 'gold' }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="ui-progress">
      <div className="ui-progress__top">
        <span>{label}</span>
        {valueText && <span className="num">{valueText}</span>}
      </div>
      <div className={cx('ui-progress__track', `ui-progress--${tone}`)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} aria-valuetext={valueText}>
        <span className="ui-progress__bar" style={{ inlineSize: `${v}%` }} />
      </div>
    </div>
  );
}

export function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('');
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <span className="ui-avatar" style={{ inlineSize: size, blockSize: size, fontSize: size * 0.38 }} role="img" aria-label={name}>
      {initialsOf(name)}
    </span>
  );
}
