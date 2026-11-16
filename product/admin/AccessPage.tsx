import { useEffect, useState } from 'react';
import { Badge, Card } from '../../src/components/ui';
import { adminHref } from '../../src/features/admin/nav';
import { useAdmin } from '../../src/features/admin/store';
import { AdminPage, useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';
import { windowState, type WindowState } from './accessView';
import './access.css';

/**
 * Phase 11G — the "Exceptional access" section of the dashboard, for the owner (D-05, approved
 * 2026-11-15). The shared preview keeps its "waiting for D-05" notice; in the product that notice was
 * out of date, so this page says the approved rule, shows the latest openings (who, why, when — the
 * rows of exceptional_access, which only the owner can read and nobody can delete) and sends the
 * owner to the student's page, where the content is opened. Nothing is opened or read from here.
 */
const P = 'product.admin.exceptional.page';
type Opening = { id: string; studentId: string; reason: string; openedAt: string; expiresAt: string; closedAt: string | null };
const TONE: Record<WindowState, 'warning' | 'neutral'> = { open: 'warning', closed: 'neutral', expired: 'neutral' };
const STATE_KEY: Record<WindowState, string> = { open: `${P}.stOpen`, closed: `${P}.stClosed`, expired: `${P}.stExpired` };

export function AccessPage() {
  const { t, tx, when } = useAdminText();
  const { state } = useAdmin();
  const { client } = useProductAuth();
  const [rows, setRows] = useState<Opening[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    void (async () => {
      const { data, error } = await client.from('exceptional_access').select('id, student_id, reason, opened_at, expires_at, closed_at')
        .order('opened_at', { ascending: false }).limit(50);
      if (!on) return;
      if (error || !data) { setFailed(true); return; }
      setRows((data as Array<Record<string, unknown>>).map((r) => ({ id: String(r.id), studentId: String(r.student_id), reason: String(r.reason),
        openedAt: String(r.opened_at), expiresAt: String(r.expires_at), closedAt: r.closed_at ? String(r.closed_at) : null })));
    })();
    return () => { on = false; };
  }, [client]);
  const now = new Date();
  return (
    <AdminPage title={t('admin.nav.access')}>
      <div className="ad-stack" data-testid="access-page">
        <Card title={t('product.admin.exceptional.title')} headingLevel={2}>
          <div className="ad-stack">
            <p>{t(`${P}.rule`)}</p>
            <p className="ad-small"><strong>{t(`${P}.howTitle`)}</strong> {t(`${P}.how`)}</p>
            <div className="ad-actions">
              <a className="ui-btn ui-btn--primary ui-btn-link" href={adminHref('students')} data-testid="access-to-students"><span className="ui-btn__label">{t(`${P}.toStudents`)}</span></a>
              <a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref('audit')}><span className="ui-btn__label">{t(`${P}.auditLink`)}</span></a>
            </div>
          </div>
        </Card>
        <Card title={t(`${P}.listTitle`)} headingLevel={2}>
          <div className="ad-stack">
            <p className="ad-small ad-muted">{t(`${P}.listDesc`)}</p>
            {failed ? <p className="ad-small" role="alert">{t(`${P}.loadError`)}</p>
              : !rows ? <p className="ad-small ad-muted" role="status">{t(`${P}.loading`)}</p>
              : !rows.length ? <p className="ad-small ad-muted" data-testid="access-empty">{t(`${P}.empty`)}</p> : (
                <ol className="xa-windows" data-testid="access-windows">
                  {rows.map((w) => {
                    const st = state.students.find((s) => s.id === w.studentId);
                    const ws = windowState(w, now);
                    return (
                      <li key={w.id} className="xa-card" data-access-state={ws}>
                        <div className="xa-window__head">
                          <span className="xa-window__name"><bdi>{st ? tx(st.name) : t(`${P}.unknown`)}</bdi></span>
                          <Badge tone={TONE[ws]}>{t(STATE_KEY[ws])}</Badge>
                        </div>
                        <dl className="xa-fields">
                          <div className="xa-field"><dt>{t(`${P}.reason`)}</dt><dd dir="auto"><bdi>{w.reason}</bdi></dd></div>
                          <div className="xa-field"><dt>{t(`${P}.opened`)}</dt><dd>{when(w.openedAt)}</dd></div>
                          <div className="xa-field"><dt>{t(w.closedAt ? `${P}.ended` : `${P}.expires`)}</dt><dd>{when(w.closedAt ?? w.expiresAt)}</dd></div>
                        </dl>
                        {st && <div className="ad-actions"><a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={adminHref('students', st.id)}><span className="ui-btn__label">{t(`${P}.openStudent`)}</span></a></div>}
                      </li>
                    );
                  })}
                </ol>
              )}
          </div>
        </Card>
      </div>
    </AdminPage>
  );
}
