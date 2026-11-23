import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatDate, formatNumber } from '../../src/lib/format';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import { loadAdminReviews, setReviewHidden, type AdminReview } from '../reviews/api';
import '../reviews/reviews.css';

/**
 * Phase 13B (Q-84 amended) — the students' public reviews, on the Feedback page. They are on the website
 * as soon as written; staff holding feedback.manage (two-step) hide or show one, audited.
 */
const T = 'product.admin.reviews';

export function Reviews() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { can } = useAdmin();
  const toast = useToast();
  const [list, setList] = useState<AdminReview[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setList(await loadAdminReviews(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  const flip = async (r: AdminReview) => {
    setBusy(r.id);
    try { await setReviewHidden(client, r.id, !r.hidden); toast.show(t(r.hidden ? `${T}.shownToast` : `${T}.hiddenToast`), 'success'); await load(); }
    catch { toast.show(t(`${T}.error`), 'error'); }
    setBusy(null);
  };
  const shown = (list ?? []).filter((r) => !r.hidden);
  const avg = shown.length ? shown.reduce((n, r) => n + r.rating, 0) / shown.length : 0;
  return (
    <Card title={t(`${T}.title`)} headingLevel={2} data-testid="admin-reviews"
      meta={list ? t(`${T}.meta`, { n: formatNumber(shown.length, fmt), avg: shown.length ? formatNumber(avg, fmt, 1) : '—' }) : undefined}>
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.desc`)}</p>
        {failed && <p className="ad-small" role="alert">{t(`${T}.error`)}</p>}
        {list && list.length === 0 && <EmptyState icon="star" title={t(`${T}.empty`)} description={t(`${T}.emptyDesc`)} />}
        {list && list.length > 0 && (
          <ul className="rv-admin">
            {list.map((r) => (
              <li key={r.id} className={`rv-admin__item${r.hidden ? ' is-hidden' : ''}`} data-review={r.id}>
                <div className="rv-admin__head">
                  <span className="rv-stars" aria-label={t('product.reviews.starsLabel', { n: formatNumber(r.rating, fmt) })}>{'★'.repeat(r.rating)}<span aria-hidden="true" className="rv-stars__off">{'★'.repeat(5 - r.rating)}</span></span>
                  {r.hidden ? <Badge tone="warning">{t(`${T}.hidden`)}</Badge> : <Badge tone="success">{t(`${T}.public`)}</Badge>}
                </div>
                <blockquote className="rv-quote">{r.body}</blockquote>
                <p className="ad-small ad-muted">
                  <bdi>{r.name}</bdi> · {t(r.showName ? `${T}.withName` : `${T}.noName`)}{r.university ? <> · <bdi>{r.university}</bdi></> : null} · {formatDate(new Date(r.at), fmt, 'short')}
                </p>
                {can('feedback.manage') && (
                  <div><Button size="sm" variant={r.hidden ? 'secondary' : 'ghost'} loading={busy === r.id} onClick={() => { void flip(r); }} data-testid="review-toggle">
                    {t(r.hidden ? `${T}.show` : `${T}.hide`)}</Button></div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
