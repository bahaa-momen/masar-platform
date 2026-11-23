import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Badge, Card, Select } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { formatNumber } from '../../../lib/format';
import type { FeedbackStatus, FeedbackType } from '../model';
import { useAdmin } from '../store';
import { useAdminMode } from '../mode';
import { AdminPage, SimTag, useAdminText, useRun } from '../ui';

const TYPES: FeedbackType[] = ['rating', 'suggestion', 'bug', 'feature'];
const STATUSES: FeedbackStatus[] = ['new', 'reviewed', 'planned', 'done', 'archived'];

/** Organising student feedback (Phase 0 §3.6). Nothing is ever published (allow_public = false). */
export function FeedbackPage() {
  const { t, tx, when, studentName, fmt } = useAdminText();
  const { state, can } = useAdmin();
  const run = useRun();
  const [type, setType] = useState<'all' | FeedbackType>('all');
  const [status, setStatus] = useState<'all' | FeedbackStatus>('all');
  const rows = useMemo(() => state.feedback
    .filter((f) => (type === 'all' || f.type === type) && (status === 'all' || f.status === status))
    .slice().sort((a, b) => b.at.localeCompare(a.at)), [state.feedback, type, status]);
  const ratings = state.feedback.filter((f) => f.rating !== null);
  const avg = ratings.length ? ratings.reduce((n, f) => n + (f.rating ?? 0), 0) / ratings.length : 0;
  const manage = can('feedback.manage');
  const { Reviews } = useAdminMode(); // Phase 13B: the public reviews (product only)
  return (
    <AdminPage title={t('admin.nav.feedback')} description={t('admin.feedback.desc')} badge={<SimTag />}>
      <div className="ad-stats">
        <div className="ad-stat"><span className="ad-stat__label">{t('admin.feedback.total')}</span><span className="ad-stat__value">{formatNumber(state.feedback.length, fmt)}</span></div>
        <div className="ad-stat"><span className="ad-stat__label">{t('admin.feedback.newCount')}</span><span className="ad-stat__value">{formatNumber(state.feedback.filter((f) => f.status === 'new').length, fmt)}</span></div>
        <div className="ad-stat"><span className="ad-stat__label">{t('admin.feedback.avg')}</span><span className="ad-stat__value">{ratings.length ? formatNumber(avg, fmt, 1) : '—'}</span></div>
      </div>
      <div className="ad-filters">
        <Select label={t('admin.feedback.type')} value={type} name="type" onChange={(e: Change) => setType(e.currentTarget.value as typeof type)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...TYPES.map((x) => ({ value: x, label: t(`admin.feedback.types.${x}`) }))]} />
        <Select label={t('admin.common.status')} value={status} name="status" onChange={(e: Change) => setStatus(e.currentTarget.value as typeof status)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...STATUSES.map((x) => ({ value: x, label: t(`admin.feedback.status.${x}`) }))]} />
      </div>
      <p className="ad-small ad-muted">{t('admin.feedback.private')}</p>
      {rows.length === 0 ? <EmptyState title={t('admin.common.noResults')} description={t('admin.common.noResultsDesc')} icon="star" /> : (
        <ul className="ad-cards" aria-label={t('admin.feedback.listLabel', { n: rows.length })}>
          {rows.map((f) => (
            <li key={f.id}>
              <Card title={t(`admin.feedback.types.${f.type}`)} meta={`${studentName(f.studentId)} · ${when(f.at)}`} data-testid="feedback-item"
                actions={<Badge tone={f.status === 'new' ? 'warning' : 'neutral'}>{t(`admin.feedback.status.${f.status}`)}</Badge>}>
                {f.rating !== null && <p className="ad-small">{t('admin.feedback.rating', { n: formatNumber(f.rating, fmt) })}</p>}
                <p>{tx(f.body)}</p>
                <Select label={t('admin.feedback.setStatus')} value={f.status} name={`fb-${f.id}`} disabled={!manage}
                  disabledReason={!manage ? t('admin.perm.missing', { perm: t('admin.perms.feedback.manage') }) : undefined}
                  options={STATUSES.map((x) => ({ value: x, label: t(`admin.feedback.status.${x}`) }))}
                  onChange={(e: Change) => run({ type: 'feedback.status', id: f.id, status: e.currentTarget.value as FeedbackStatus }, 'admin.feedback.saved')} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      {Reviews && <Reviews />}
    </AdminPage>
  );
}
