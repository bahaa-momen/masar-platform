import { EmptyState, PlannedNotice } from '../../../components/states';
import { adminHref, type AdminSection } from '../nav';
import { AdminPage, useAdminText } from '../ui';

export function AdminNotFound() {
  const { t } = useAdminText();
  return (
    <AdminPage title={t('admin.notFound.title')}>
      <EmptyState title={t('admin.notFound.title')} description={t('admin.notFound.desc')} icon="search"
        action={<a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref('overview')}><span className="ui-btn__label">{t('admin.notFound.back')}</span></a>} />
    </AdminPage>
  );
}

/** A section that waits for a pending decision (D-05: exceptional access). Locked for everyone, owner included. */
export function PendingSection({ section }: { section: AdminSection }) {
  const { t } = useAdminText();
  return (
    <AdminPage title={t(`admin.nav.${section.id}`)}>
      <div data-testid="pending-section">
        <PlannedNotice title={t('admin.pending.title', { id: section.pending ?? '' })} description={t(`admin.pending.${section.id}`)} />
      </div>
    </AdminPage>
  );
}

/** Phase 2: a section built in a later phase (support, feedback, contact → Phase 10). */
export function LaterSection({ section, phase }: { section: AdminSection; phase: string }) {
  const { t } = useAdminText();
  return (
    <AdminPage title={t(`admin.nav.${section.id}`)}>
      <div data-testid="later-section">
        <PlannedNotice title={t('admin.later.title', { n: phase })} description={t('admin.later.desc')} />
      </div>
    </AdminPage>
  );
}
