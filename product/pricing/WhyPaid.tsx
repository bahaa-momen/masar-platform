import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Modal } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import type { IconName } from '../../src/components/icons/Icon';
import { appHref } from '../../src/features/app/nav';
import './free.css';

/**
 * Phase 13M-3 (owner, 2026-11-30: message B alone): beside every upgrade button, a small question that
 * opens a short, honest explanation of why MADAR is not entirely free. No promise of refunds or grades.
 */
const W = 'product.pricing.why';

const POINTS: Array<{ k: 'p1' | 'p2' | 'p3'; icon: IconName; tone: 'brand' | 'gold' | 'success' }> = [
  { k: 'p1', icon: 'spark', tone: 'gold' },
  { k: 'p2', icon: 'shield', tone: 'brand' },
  { k: 'p3', icon: 'users', tone: 'success' },
];

/**
 * The button sits inside cards that make their own stacking context (a fixed dialog inside them would be
 * clipped and covered by the next card), so the dialog opens at the top of the app (or of the page).
 */
const modalHost = (): Element => document.querySelector('.st-app') ?? document.body;

/** `toPlans`: a button to the plans (in the app; not on the website or the plans page itself). */
export function WhyPaid({ className, toPlans = true }: { className?: string; toPlans?: boolean }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`fr-why${className ? ` ${className}` : ''}`} onClick={() => setOpen(true)} data-testid="why-paid">
        <Icon name="help" size={15} /><span>{t(`${W}.link`)}</span>
      </button>
      {open && createPortal(<Modal open={open} onClose={() => setOpen(false)} title={t(`${W}.title`)}
        footer={<>
          {toPlans && <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('subscription')} onClick={() => setOpen(false)} data-testid="why-paid-plans"><span className="ui-btn__label">{t(`${W}.plans`)}</span></a>}
          <Button variant="primary" onClick={() => setOpen(false)} data-testid="why-paid-close">{t(`${W}.close`)}</Button>
        </>}>
        <div className="fr-why__body" data-testid="why-paid-dialog">
          <p className="fr-why__lead">{t(`${W}.lead`)}</p>
          <ul className="fr-why__list">
            {POINTS.map((p) => (
              <li key={p.k} className={`fr-why__item st-tone--${p.tone}`}>
                <span className="fr-why__icon" aria-hidden="true"><Icon name={p.icon} size={22} /></span>
                <span className="fr-why__text">
                  <strong className="fr-why__h">{t(`${W}.${p.k}h`)}</strong>
                  <span>{t(`${W}.${p.k}`)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </Modal>, modalHost())}
    </>
  );
}
