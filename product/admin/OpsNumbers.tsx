import { Fragment, useEffect, useState } from 'react';
import { Badge, Card, Progress, Table } from '../../src/components/ui';
import { formatNumber } from '../../src/lib/format';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';
import { ClientErrors } from './ClientErrors';
import { AiFeedbackCard } from './AiFeedback';

/**
 * Phase 10D (Q-85 b), product only: the operations numbers — aggregates from admin_ops_summary()
 * (reports.view), never a student's content. Feature use is an anonymous daily counter per section.
 */
const O = 'product.admin.ops';
type Summary = {
  students: { total: number; new7: number; new30: number; states: Record<string, number> };
  expiring7: number;
  tickets: { open: number; pending: number; resolved: number; unassigned: number; oldestOpenHours: number; new7: number };
  feedback: { new: number; avgRating30: number | null; ratings30: number };
  storageBytes: number;
  usage7: Record<string, number>; usage30: Record<string, number>;
  staff: Array<{ id: string; role: string; active: boolean; available: boolean; students: number; expiring7: number; tickets: number }>;
};
const STATES = ['active', 'free', 'read_only', 'locked', 'pending', 'suspended', 'deactivated', 'none'];

export function OpsNumbers() {
  const { t, fmt, staffName } = useAdminText();
  const { client } = useProductAuth();
  const [d, setD] = useState<Summary | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error } = await client.rpc('admin_ops_summary');
      if (live) setD(error || !data ? null : (data as Summary));
    })();
    return () => { live = false; };
  }, [client]);
  const n = (v: number | null | undefined) => formatNumber(Number(v ?? 0), fmt);
  if (d === undefined) return <p className="ad-small ad-muted" role="status">{t(`${O}.loading`)}</p>;
  if (d === null) return <p className="ad-small ad-muted" role="alert">{t(`${O}.error`)}</p>;
  const usage = Object.entries(d.usage30).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...usage.map(([, v]) => v));
  const gb = d.storageBytes / 1024 / 1024 / 1024;
  return (
    <div className="ad-grid" data-testid="ops-numbers">
      <Card title={t(`${O}.studentsTitle`)} headingLevel={2}>
        <dl className="ad-dl">
          <dt>{t(`${O}.total`)}</dt><dd data-ops="students-total">{n(d.students.total)}</dd>
          <dt>{t(`${O}.new7`)}</dt><dd>{n(d.students.new7)}</dd>
          <dt>{t(`${O}.new30`)}</dt><dd>{n(d.students.new30)}</dd>
          <dt>{t(`${O}.expiring7`)}</dt><dd>{n(d.expiring7)}</dd>
          {STATES.filter((s) => d.students.states[s]).map((s) => <Fragment key={s}><dt>{t(`${O}.states.${s}`)}</dt><dd>{n(d.students.states[s])}</dd></Fragment>)}
        </dl>
      </Card>
      <Card title={t(`${O}.supportTitle`)} headingLevel={2}>
        <dl className="ad-dl">
          <dt>{t(`${O}.open`)}</dt><dd data-ops="tickets-open">{n(d.tickets.open)}</dd>
          <dt>{t(`${O}.pending`)}</dt><dd>{n(d.tickets.pending)}</dd>
          <dt>{t(`${O}.unassigned`)}</dt><dd>{n(d.tickets.unassigned)}</dd>
          <dt>{t(`${O}.oldest`)}</dt><dd>{t(`${O}.hours`, { n: n(d.tickets.oldestOpenHours) })}</dd>
          <dt>{t(`${O}.tickets7`)}</dt><dd>{n(d.tickets.new7)}</dd>
          <dt>{t(`${O}.feedbackNew`)}</dt><dd>{n(d.feedback.new)}</dd>
          <dt>{t(`${O}.rating`)}</dt><dd>{d.feedback.avgRating30 == null ? '—' : t(`${O}.ratingValue`, { n: formatNumber(Number(d.feedback.avgRating30), fmt, 1), c: n(d.feedback.ratings30) })}</dd>
          <dt>{t(`${O}.storage`)}</dt><dd dir="ltr">{gb >= 1 ? `${formatNumber(gb, fmt, 2)} GB` : `${formatNumber(d.storageBytes / 1024 / 1024, fmt, 1)} MB`}</dd>
        </dl>
      </Card>
      <Card title={t(`${O}.usageTitle`)} meta={t(`${O}.usageMeta`)} headingLevel={2}>
        {usage.length ? (
          <div className="ad-stack" data-testid="ops-usage">
            {usage.map(([k, v]) => (
              <Progress key={k} value={Math.round((v / max) * 100)} label={t(`${O}.features.${k}`)}
                valueText={t(`${O}.usageValue`, { m: n(v), w: n(d.usage7[k] ?? 0) })} />
            ))}
          </div>
        ) : <p className="ad-small ad-muted">{t(`${O}.noUsage`)}</p>}
      </Card>
      <Card title={t(`${O}.staffTitle`)} headingLevel={2}>
        <Table caption={t(`${O}.staffTitle`)} rowKey={(r) => r.id} rows={d.staff.filter((s) => s.active)}
          columns={[
            { key: 'name', header: t(`${O}.name`), render: (r) => <>{staffName(r.id)} {r.available && <Badge tone="success">{t(`${O}.available`)}</Badge>}</> },
            { key: 'students', header: t(`${O}.responsibleFor`), render: (r) => n(r.students) },
            { key: 'exp', header: t(`${O}.expiring7`), render: (r) => n(r.expiring7) },
            { key: 'tickets', header: t(`${O}.assigned`), render: (r) => n(r.tickets) },
          ]} />
      </Card>
      <AiFeedbackCard />
      <ClientErrors />
    </div>
  );
}
