import type { ReactNode } from 'react';
import { useApp } from '../../i18n/I18nProvider';
import { Icon, type IconName } from '../../components/icons/Icon';
import { formatInteger } from '../../lib/format';
import type { HomeSection } from '../../config/routes';

/** A landing section with a focusable heading (target of in-page navigation). */
export function PubSection({ id, title, desc, children, tone = 'plain' }: { id: HomeSection | string; title: string; desc?: string; children: ReactNode; tone?: 'plain' | 'tinted' }) {
  return (
    <section id={id} className={`pub-section pub-section--${tone}`} aria-labelledby={`${id}-title`}>
      <div className="pub-container">
        <header className="pub-section__head">
          <h2 id={`${id}-title`} tabIndex={-1} className="pub-section__title">{title}</h2>
          {desc && <p className="pub-section__desc">{desc}</p>}
        </header>
        {children}
      </div>
    </section>
  );
}

export function FeatureCard({ icon, title, desc }: { icon: IconName; title: string; desc: string }) {
  return (
    <li className="pub-feature">
      <span className="pub-feature__icon"><Icon name={icon} size={22} /></span>
      <h3 className="pub-feature__title">{title}</h3>
      <p className="pub-feature__desc">{desc}</p>
    </li>
  );
}

/** Numbered activation steps (shared by the landing page and the subscription page). */
export function ActivationSteps({ headingLevel = 3 }: { headingLevel?: 3 | 4 }) {
  const { t, fmt } = useApp();
  const H = headingLevel === 3 ? 'h3' : 'h4';
  return (
    <ol className="pub-steps">
      {[1, 2, 3].map((n) => (
        <li key={n} className="pub-step">
          <span className="pub-step__num num" aria-hidden="true">{formatInteger(n, fmt)}</span>
          <div>
            <H className="pub-step__title">{t(`public.how.s${n}`)}</H>
            <p className="pub-step__desc">{t(`public.how.s${n}d`)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
