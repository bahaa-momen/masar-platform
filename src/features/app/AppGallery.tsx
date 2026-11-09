import { useApp } from '../../i18n/I18nProvider';
import { Badge, Button, Card } from '../../components/ui';
import { AccountStatusBanner, EmptyState, ErrorState, ForbiddenState, PlannedNotice, Skeleton } from '../../components/states';
import { DisplaySettings } from '../../components/settings/DisplaySettings';
import { Icon } from '../../components/icons/Icon';
import { formatNumber } from '../../lib/format';
import { GROUPS, appHref } from './nav';
import { SampleBadge } from './common';

/**
 * #app/gallery — review page for the student-app building blocks in every state.
 * Outside the access gate on purpose, so it holds no academic data at all (only UI states).
 */
export function AppGallery() {
  const { t, fmt } = useApp();
  return (
    <div className="st-gallery">
      <main id="main" tabIndex={-1} className="st-main">
        <header className="st-page-head">
          <div className="st-page-head__text">
            <div className="st-page-head__row"><h1 id="page-title" tabIndex={-1} className="st-page-head__title">{t('student.gallery.title')}</h1><SampleBadge /></div>
            <p className="st-page-head__desc">{t('student.gallery.desc')}</p>
          </div>
          <div className="st-page-head__actions"><a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('home')}><span className="ui-btn__label">{t('student.gallery.toApp')}</span></a></div>
        </header>
        <DisplaySettings compact namePrefix="gal-" />
        <div className="st-grid">
          <Card title={t('student.gallery.navTitle')}>
            <ul className="st-gallery__nav">
              {GROUPS.map((g) => (
                <li key={g.id}><strong>{t(`student.groups.${g.id}`)}</strong>
                  <ul>{g.sections.map((s) => <li key={s.id}><Icon name={s.icon} size={16} /> {t(`student.nav.${s.id}`)} {s.kind === 'planned' && <Badge>{t('student.nav.soon')}</Badge>}</li>)}</ul>
                </li>
              ))}
            </ul>
          </Card>
          <Card title={t('student.gallery.bannersTitle')}>
            <div className="st-stack">
              <AccountStatusBanner kind="expiring" title={t('student.access.expiringTitle')} description={t('student.gallery.exampleOnly')} />
              <AccountStatusBanner kind="readonly" title={t('student.access.readOnlyTitle')} description={t('student.gallery.exampleOnly')} />
            </div>
          </Card>
          <Card title={t('student.gallery.statesTitle')}>
            <div className="st-stack">
              <Skeleton lines={2} label={t('student.states.loading', { what: t('student.gallery.sampleWhat') })} />
              <EmptyState title={t('student.gallery.emptyExample')} />
              <ErrorState title={t('student.states.errorTitle', { what: t('student.gallery.sampleWhat') })} description={t('student.states.errorDesc')} />
              <ForbiddenState title={t('student.states.deniedTitle')} description={t('student.states.deniedDesc')} />
            </div>
          </Card>
          <Card title={t('student.gallery.writeTitle')}>
            <div className="st-stack">
              <Button variant="primary" icon="plus" disabledReason={t('student.write.preview')}>{t('student.form.save')}</Button>
              <Button variant="primary" icon="plus" disabledReason={t('student.write.readOnly')}>{t('student.form.save')}</Button>
              <PlannedNotice title={t('student.planned.title', { n: formatNumber(7, fmt) })} description={t('student.planned.review')} />
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
