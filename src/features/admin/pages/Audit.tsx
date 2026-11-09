import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Select, Table } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import type { AuditEntry, AuditValue } from '../model';
import { useAdmin } from '../store';
import { adminHref } from '../nav';
import { AdminPage, SimTag, useAdminText } from '../ui';

const fmtVals = (o: Record<string, AuditValue> | null) => (o ? Object.entries(o).map(([k, v]) => `${k}: ${v === null ? '—' : String(v)}`).join(' · ') : '—');

/** Read-only audit log (owner only). There is no edit or delete control, and no action that changes it. */
export function AuditPage() {
  const { t, when, staffName, studentName } = useAdminText();
  const { state } = useAdmin();
  const [kind, setKind] = useState<'all' | AuditEntry['targetKind']>('all');
  const [actor, setActor] = useState('all');
  const rows = useMemo(() => state.audit
    .filter((a) => (kind === 'all' || a.targetKind === kind) && (actor === 'all' || a.actorId === actor))
    .slice().reverse(), [state.audit, kind, actor]);
  const target = (a: AuditEntry) => {
    if (a.targetKind === 'student') return state.students.some((s) => s.id === a.targetId) ? <a href={adminHref('students', a.targetId)}>{studentName(a.targetId)}</a> : t('admin.common.deletedStudent');
    if (a.targetKind === 'subscription') { const s = state.subscriptions.find((x) => x.id === a.targetId); return s ? studentName(s.studentId) : a.targetId; }
    if (a.targetKind === 'ticket') return <a href={adminHref('support', a.targetId)}>{a.targetId}</a>;
    if (a.targetKind === 'staff') return staffName(a.targetId);
    return t(`admin.audit.kinds.${a.targetKind}`);
  };
  return (
    <AdminPage title={t('admin.nav.audit')} description={t('admin.audit.desc')} badge={<SimTag />}>
      <div className="ad-filters">
        <Select label={t('admin.audit.kind')} value={kind} name="kind" onChange={(e: Change) => setKind(e.currentTarget.value as typeof kind)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...(['student', 'subscription', 'ticket', 'feedback', 'staff', 'settings'] as const).map((k) => ({ value: k, label: t(`admin.audit.kinds.${k}`) }))]} />
        <Select label={t('admin.common.by')} value={actor} name="actor" onChange={(e: Change) => setActor(e.currentTarget.value)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...state.staff.map((s) => ({ value: s.id, label: staffName(s.id) }))]} />
      </div>
      <Table caption={t('admin.audit.caption', { n: rows.length })} rowKey={(r) => r.id} rows={rows}
        empty={<EmptyState title={t('admin.audit.empty')} description={t('admin.audit.emptyDesc')} icon="log" />}
        columns={[
          { key: 'at', header: t('admin.common.when'), render: (r) => when(r.at) },
          { key: 'by', header: t('admin.common.by'), render: (r) => staffName(r.actorId) },
          { key: 'action', header: t('admin.common.action'), render: (r) => <span data-audit={r.action}>{t(`admin.audit.actions.${r.action}`)}</span> },
          { key: 'target', header: t('admin.audit.target'), render: target },
          { key: 'change', header: t('admin.audit.change'), render: (r) => <span className="ad-small" dir="ltr">{fmtVals(r.before)} → {fmtVals(r.after)}</span> },
        ]} />
    </AdminPage>
  );
}
