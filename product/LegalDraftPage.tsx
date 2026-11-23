import { useApp } from '../src/i18n/I18nProvider';
import { ButtonLink } from '../src/components/navigation';
import { LegalSections } from '../src/features/auth/LegalDialog';
import './legal.css';

/**
 * Phase 2 (step 9) drafts, replaced in Phase 13C (Q-139 amended) by the texts the student accepts at
 * sign-up (product.legalText). The texts open from the sign-up consent box; this address stays only for
 * the links that already point here (the settings' privacy link) and shows the very same text.
 */
export function LegalDraftPage({ kind }: { kind: 'privacy' | 'terms' }) {
  const { t } = useApp();
  return (
    <div className="pub-page">
      <div className="pub-container pub-page__narrow legal" data-testid={`legal-${kind}`}>
        <h1 id="page-title" tabIndex={-1}>{t(`product.legalText.${kind}.title`)}</h1>
        <LegalSections kind={kind} />
        <div><ButtonLink to="home" icon="arrowBack">{t('public.planned.back')}</ButtonLink></div>
      </div>
    </div>
  );
}
