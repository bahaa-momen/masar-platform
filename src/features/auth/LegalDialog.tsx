import { useApp } from '../../i18n/I18nProvider';
import { Button, Modal } from '../../components/ui';

/**
 * Phase 13C (Q-139 amended), product only: the terms of use and the privacy policy the student accepts at
 * sign-up (product.legalText.<kind>.s1h … sNp). Shown in a dialog from the consent box.
 */
export function LegalSections({ kind }: { kind: 'terms' | 'privacy' }) {
  const { t } = useApp();
  const base = `product.legalText.${kind}`;
  const n = Number(t(`${base}.count`)) || 0;
  return (
    <div className="legal-text" data-testid={`legal-text-${kind}`}>
      <p className="pub-muted legal-text__meta">{t('product.legalText.version')} · {t('product.legalText.notLawyer')}</p>
      {Array.from({ length: n }, (_, i) => i + 1).map((i) => (
        <section key={i} className="legal-text__section">
          <h3 className="legal-text__h">{t(`${base}.s${i}h`)}</h3>
          <p>{t(`${base}.s${i}p`)}</p>
        </section>
      ))}
    </div>
  );
}

export function LegalDialog({ kind, onClose }: { kind: 'terms' | 'privacy' | null; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Modal open={kind !== null} onClose={onClose} title={kind ? t(`product.legalText.${kind}.title`) : ''}
      footer={<Button variant="primary" onClick={onClose} data-testid="legal-close">{t('product.legalText.close')}</Button>}>
      {kind && <LegalSections kind={kind} />}
    </Modal>
  );
}
