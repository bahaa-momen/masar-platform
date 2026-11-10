import { useApp } from '../src/i18n/I18nProvider';
import { AccountStatusBanner } from '../src/components/states';
import { ButtonLink } from '../src/components/navigation';
import './legal.css';

/** Number of sections in each draft (product.legal.<kind>.s1 … sN in the i18n files). */
const SECTIONS = { privacy: 9, terms: 10 } as const;

/**
 * Phase 2 (step 9): DRAFT privacy policy and terms of use, clearly labelled as drafts awaiting
 * a lawyer's review. The approved text replaces them before launch (Phase 13).
 */
export function LegalDraftPage({ kind }: { kind: keyof typeof SECTIONS }) {
  const { t, brandName } = useApp();
  const base = `product.legal.${kind}`;
  const n = SECTIONS[kind];
  return (
    <div className="pub-page">
      <div className="pub-container pub-page__narrow legal" data-testid={`legal-${kind}`}>
        <h1 id="page-title" tabIndex={-1}>{t(`${base}.title`)}</h1>
        <AccountStatusBanner kind="expiring" title={t('product.legal.draftTitle')} description={<p>{t('product.legal.draft')}</p>} />
        <p className="pub-muted">{t('product.legal.updated')}</p>
        {Array.from({ length: n }, (_, i) => `s${i + 1}`).map((s) => (
          <section key={s} className="legal__section" aria-labelledby={`legal-${s}`}>
            <h2 id={`legal-${s}`} className="legal__h">{t(`${base}.${s}.h`, { name: brandName })}</h2>
            <p>{t(`${base}.${s}.p`, { name: brandName })}</p>
          </section>
        ))}
        <div><ButtonLink to="home" icon="arrowBack">{t('public.planned.back')}</ButtonLink></div>
      </div>
    </div>
  );
}
