import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Select, Table, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import type { AuditEntry, AuditValue } from '../model';
import { useAdmin } from '../store';
import { adminHref } from '../nav';
import { useAdminMode } from '../mode';
import { AdminPage, SimTag, useAdminText } from '../ui';

const fmtVals = (o: Record<string, AuditValue> | null) => (o ? Object.entries(o).map(([k, v]) => `${k}: ${v === null ? '—' : String(v)}`).join(' · ') : '—');

/** Read-only audit log (owner only). There is no edit or delete control, and no action that changes it. */
export function AuditPage() {
  const { t, when, staffName, studentName } = useAdminText();
  const { state } = useAdmin();
  const { live } = useAdminMode();
  const [kind, setKind] = useState<'all' | AuditEntry['targetKind']>('all');
  const [actor, setActor] = useState('all');
  // Phase 10D, product only: also by action and by date (the preview keeps its two filters)
  const [action, setAction] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const actions = useMemo(() => [...new Set(state.audit.map((a) => a.action))].sort(), [state.audit]);
  const rows = useMemo(() => state.audit
    .filter((a) => (kind === 'all' || a.targetKind === kind) && (actor === 'all' || a.actorId === actor))
    .filter((a) => (action === 'all' || a.action === action) && (!from || a.at.slice(0, 10) >= from) && (!to || a.at.slice(0, 10) <= to))
    .slice().reverse(), [state.audit, kind, actor, action, from, to]);
  const kinds = (live
    ? ['student', 'subscription', 'ticket', 'feedback', 'staff', 'settings', 'account', 'library', 'announcement', 'tip', 'verse', 'access']
    : ['student', 'subscription', 'ticket', 'feedback', 'staff', 'settings']) as Array<AuditEntry['targetKind']>;
  const target = (a: AuditEntry) => {
    if (a.targetKind === 'student' || (a.targetKind as string) === 'access') return state.students.some((s) => s.id === a.targetId) ? <a href={adminHref('students', a.targetId)}>{studentName(a.targetId)}</a> : t('admin.common.deletedStudent');
    if (a.targetKind === 'subscription') { const s = state.subscriptions.find((x) => x.id === a.targetId); return s ? studentName(s.studentId) : a.targetId; }
    if (a.targetKind === 'ticket') return <a href={adminHref('support', a.targetId)}>{a.targetId}</a>;
    if (a.targetKind === 'staff') return staffName(a.targetId);
    return t(`admin.audit.kinds.${a.targetKind}`);
  };
  return (
    <AdminPage title={t('admin.nav.audit')} description={t('admin.audit.desc')} badge={<SimTag />}>
      <div className="ad-filters">
        <Select label={t('admin.audit.kind')} value={kind} name="kind" onChange={(e: Change) => setKind(e.currentTarget.value as typeof kind)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...kinds.map((k) => ({ value: k, label: t(`admin.audit.kinds.${k}`) }))]} />
        <Select label={t('admin.common.by')} value={actor} name="actor" onChange={(e: Change) => setActor(e.currentTarget.value)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...state.staff.map((s) => ({ value: s.id, label: staffName(s.id) }))]} />
        {live && <>
          <Select label={t('admin.common.action')} value={action} name="action" onChange={(e: Change) => setAction(e.currentTarget.value)}
            options={[{ value: 'all', label: t('admin.common.all') }, ...actions.map((x) => ({ value: x, label: t(`admin.audit.actions.${x}`) }))]} />
          <TextField label={t('product.admin.audit.from')} type="date" dir="ltr" value={from} name="from" onChange={(e: Change) => setFrom(e.currentTarget.value)} />
          <TextField label={t('product.admin.audit.to')} type="date" dir="ltr" value={to} name="to" onChange={(e: Change) => setTo(e.currentTarget.value)} />
        </>}
      </div>
      {live && <p className="ad-small ad-muted">{t('product.admin.audit.limit')}</p>}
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
