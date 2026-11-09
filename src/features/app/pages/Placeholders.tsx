import { useApp } from '../../../i18n/I18nProvider';
import { formatInteger } from '../../../lib/format';
import { EmptyState, PlannedNotice } from '../../../components/states';
import { Badge } from '../../../components/ui';
import { PageHeader } from '../common';
import { appHref, type SectionDef } from '../nav';

/** One of the 5 "under construction" sections (plan §3.1): no fake controls, only what is planned and when. */
export function PlannedSection({ section }: { section: SectionDef }) {
  const { t, fmt } = useApp();
  const phase = formatInteger(section.phase ?? 0, fmt);
  return (
    <div className="st-page" data-page={section.id}>
      <PageHeader title={t(`student.nav.${section.id}`)} badge={<Badge tone="neutral">{t('student.planned.badge', { n: phase })}</Badge>} />
      <PlannedNotice title={t('student.planned.title', { n: phase })} description={t(`student.planned.${section.id}`)} />
      <p className="st-muted">{t('student.planned.noControls')}</p>
    </div>
  );
}

/**
 * Interim-preview placeholder (decision 2026-11-07, previews): an interactive section whose
 * page is built in a later 1D task. Removed once every 1D section is built.
 */
export function NotBuiltYet({ section, task }: { section: SectionDef; task: string }) {
  const { t } = useApp();
  return (
    <div className="st-page" data-page={section.id}>
      <PageHeader title={t(`student.nav.${section.id}`)} badge={<Badge tone="warning">{t('student.interim.badge')}</Badge>} />
      <EmptyState icon="map" title={t('student.interim.title', { task })} description={t('student.interim.desc')} />
    </div>
  );
}

export function AppNotFound() {
  const { t } = useApp();
  return (
    <div className="st-page" data-page="not-found">
      <PageHeader title={t('student.notFound.title')} />
      <EmptyState icon="search" title={t('student.notFound.desc')}
        action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('home')}><span className="ui-btn__label">{t('student.notFound.home')}</span></a>} />
    </div>
  );
}
