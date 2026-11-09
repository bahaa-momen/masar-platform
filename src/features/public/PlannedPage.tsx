import { useApp } from '../../i18n/I18nProvider';
import { PlannedNotice } from '../../components/states';
import { ButtonLink } from '../../components/navigation';

/** Honest placeholder for pages outside 1B: no fake forms or buttons. */
export function PlannedPage({ titleKey, phaseKey, descKey }: { titleKey: string; phaseKey: string; descKey: string }) {
  const { t } = useApp();
  return (
    <div className="pub-page">
      <div className="pub-container pub-page__narrow">
        <h1 id="page-title" tabIndex={-1}>{t(titleKey)}</h1>
        <PlannedNotice title={t('public.planned.title', { phase: t(phaseKey) })} description={t(descKey)} />
        <div><ButtonLink to="home" icon="arrowBack">{t('public.planned.back')}</ButtonLink></div>
      </div>
    </div>
  );
}

export function NotFound() {
  const { t } = useApp();
  return (
    <div className="pub-page">
      <div className="pub-container pub-page__narrow">
        <h1 id="page-title" tabIndex={-1}>{t('public.notFound.title')}</h1>
        <p className="pub-muted">{t('public.notFound.desc')}</p>
        <div><ButtonLink to="home" icon="arrowBack">{t('public.planned.back')}</ButtonLink></div>
      </div>
    </div>
  );
}
