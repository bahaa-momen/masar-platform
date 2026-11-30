import { useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Modal } from '../../src/components/ui';
import { Icon } from '../../src/components/icons/Icon';
import './free.css';

/**
 * Phase 13M-3 (owner, 2026-11-30: message B alone): beside every upgrade button, a small question that
 * opens a short, honest explanation of why MADAR is not entirely free. No promise of refunds or grades.
 */
const W = 'product.pricing.why';

export function WhyPaid({ className }: { className?: string }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`fr-why${className ? ` ${className}` : ''}`} onClick={() => setOpen(true)} data-testid="why-paid">
        <Icon name="help" size={15} /><span>{t(`${W}.link`)}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${W}.title`)}
        footer={<Button variant="primary" onClick={() => setOpen(false)} data-testid="why-paid-close">{t(`${W}.close`)}</Button>}>
        <div className="fr-why__body" data-testid="why-paid-dialog">
          <ol className="fr-why__list">
            <li>{t(`${W}.p1`)}</li>
            <li>{t(`${W}.p2`)}</li>
            <li>{t(`${W}.p3`)}</li>
          </ol>
        </div>
      </Modal>
    </>
  );
}
