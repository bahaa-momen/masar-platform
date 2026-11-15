import { useMemo } from 'react';
import { Badge, Card, Progress } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { formatNumber } from '../../../lib/format';
import { subView, type SubView } from '../model';
import { FEATURE_USAGE } from '../seed';
import { useAdmin } from '../store';
import { adminHref } from '../nav';
import { AdminPage, SimTag, SubBadge, useAdminText } from '../ui';
import { useProductMode } from '../../../lib/productMode';
import { useAdminMode } from '../mode';

/** Aggregated numbers only (Phase 0 §2.3): no student content and no per-student analytics. */
export function OverviewPage() {
  const { t, tx, when, fmt } = useAdminText();
  const { state, now, can, actorId } = useAdmin();
  const product = useProductMode(); // Phase 2: no sample usage numbers (Phase 10D: the real ones come from OpsNumbers)
  const { OpsNumbers } = useAdminMode();
  const soon = Math.max(...state.settings.reminderDays);
  const views = useMemo(() => state.subscriptions.map((s) => ({ s, v: subView(s, now, soon) })), [state.subscriptions, now, soon]);
  const count = (...v: SubView[]) => views.filter((x) => v.includes(x.v)).length;
  const upcoming = views.filter((x) => x.v === 'expiring' || x.v === 'readOnly').sort((a, b) => (a.s.expiresAt ?? '').localeCompare(b.s.expiresAt ?? '')).slice(0, 6);
  // Phase 10A (Q-78 a), product only: the renewals of the students she/he is responsible for, all of them
  const mine = views.filter((x) => (x.v === 'expiring' || x.v === 'readOnly' || x.v === 'locked') && state.students.find((st) => st.id === x.s.studentId)?.responsible === actorId)
    .sort((a, b) => (a.s.expiresAt ?? '').localeCompare(b.s.expiresAt ?? ''));
  const openTickets = state.tickets.filter((k) => k.status === 'open');
  const unassigned = openTickets.filter((k) => !k.assignedTo).length;
  const max = Math.max(...FEATURE_USAGE.map((f) => f.count));
  const stats: Array<{ id: string; value: number; href?: string }> = [
    { id: 'students', value: state.students.length, href: can('users.view') ? adminHref('students') : undefined },
    { id: 'active', value: count('active', 'expiring') },
    { id: 'expiring', value: count('expiring') },
    { id: 'expired', value: count('readOnly', 'locked') },
    { id: 'pending', value: count('pending') },
    { id: 'tickets', value: openTickets.length, href: can('tickets.view') ? adminHref('support') : undefined },
    { id: 'feedback', value: state.feedback.filter((f) => f.status === 'new').length, href: can('feedback.view') ? adminHref('feedback') : undefined },
  ];
  return (
    <AdminPage title={t('admin.nav.overview')} description={t('admin.overview.desc')} badge={<SimTag />}>
      <ul className="ad-stats" aria-label={t('admin.overview.statsLabel')}>
        {stats.map((s) => (
          <li key={s.id} className="ad-stat" data-stat={s.id}>
            <span className="ad-stat__label">{t(`admin.overview.stats.${s.id}`)}</span>
            <span className="ad-stat__value">{formatNumber(s.value, fmt)}</span>
            {s.href && <a className="ad-small" href={s.href}>{t('admin.overview.open')}</a>}
          </li>
        ))}
      </ul>
      <div className="ad-grid">
        <Card title={t('admin.overview.renewals')} meta={t('admin.overview.renewalsMeta', { days: soon })} headingLevel={2}>
          {upcoming.length ? (
            <ul className="ad-list">
              {upcoming.map(({ s, v }) => {
                const st = state.students.find((x) => x.id === s.studentId);
                return <li key={s.id}><span>{st ? tx(st.name) : '—'}</span> <SubBadge view={v} /> <span className="ad-small ad-muted">{when(s.expiresAt)}</span></li>;
              })}
            </ul>
          ) : <EmptyState title={t('admin.overview.noRenewals')} icon="check" />}
          {can('subscriptions.view') && <a href={adminHref('subscriptions')}>{t('admin.overview.allSubs')}</a>}
        </Card>
        {product && mine.length > 0 && (
          <Card title={t('admin.overview.mine')} meta={t('admin.overview.mineMeta', { n: formatNumber(mine.length, fmt) })} headingLevel={2}>
            <ul className="ad-list" data-testid="overview-mine">
              {mine.map(({ s, v }) => {
                const st = state.students.find((x) => x.id === s.studentId);
                return <li key={s.id} data-sub={s.id}><a href={adminHref('students', s.studentId)}>{st ? tx(st.name) : '—'}</a> <SubBadge view={v} /> <span className="ad-small ad-muted">{when(s.expiresAt)}</span></li>;
              })}
            </ul>
          </Card>
        )}
        {(!product || can('tickets.view')) && <Card title={t('admin.overview.support')} headingLevel={2}>
          <p>{t('admin.overview.supportLine', { open: formatNumber(openTickets.length, fmt), none: formatNumber(unassigned, fmt) })}</p>
          {unassigned > 0 && <Badge tone="warning">{t('admin.overview.needsOwner')}</Badge>}
        </Card>}
        {!product && <Card title={t('admin.overview.usage')} meta={t('admin.overview.usageMeta')} headingLevel={2} actions={<SimTag />}>
          <div className="ad-stack">
            {FEATURE_USAGE.map((f) => (
              <Progress key={f.key} value={Math.round((f.count / max) * 100)} label={t(`student.nav.${f.key}`)} valueText={formatNumber(f.count, fmt)} />
            ))}
          </div>
        </Card>}
      </div>
      {OpsNumbers && can('reports.view') && <OpsNumbers />}
    </AdminPage>
  );
}
