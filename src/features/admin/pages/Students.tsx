import type { ChangeEvent } from 'react';
import type { Change } from '../ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, Checkbox, Modal, Select, Table, TextArea, TextField } from '../../../components/ui';
import { EmptyState, ErrorState } from '../../../components/states';
import { formatNumber } from '../../../lib/format';
import { subView, type Student, type StudentStatus } from '../model';
import { LINKED_STUDENT, useAdmin, type DispatchResult } from '../store';
import { adminHref } from '../nav';
import { AdminPage, PermButton, PRESET_DAYS, SimTag, SubBadge, fieldError, useAdminText, useRun } from '../ui';
import { SubActions, SubHistory } from './Subscriptions';
import { useProductMode } from '../../../lib/productMode';
import { useAdminMode } from '../mode';

const STATUS_TONE: Record<StudentStatus, 'neutral' | 'success' | 'danger'> = { pending: 'neutral', active: 'success', suspended: 'danger' };
export function StudentStatusBadge({ status }: { status: StudentStatus }) {
  const { t } = useAdminText();
  return <Badge tone={STATUS_TONE[status]}>{t(`admin.students.status.${status}`)}</Badge>;
}

function AddStudentDialog({ onClose }: { onClose: () => void }) {
  const { t, tx } = useAdminText();
  const { state, can } = useAdmin();
  const run = useRun();
  const [v, setV] = useState({ name: '', email: '', phone: '', responsible: '', activate: false, days: '30' });
  const [res, setRes] = useState<DispatchResult | null>(null);
  const [touched, setTouched] = useState(false);
  const canActivate = can('subscriptions.manage');
  const nameErr = touched && !v.name.trim() ? t('validation.required') : undefined;
  const emailErr = touched && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim()) ? t('validation.email') : undefined;
  const staffOpts = state.staff.filter((s) => s.active).map((s) => ({ value: s.id, label: tx(s.name) }));

  const submit = () => {
    setTouched(true);
    if (!v.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim())) return;
    const r = run({ type: 'student.create', name: v.name, email: v.email, phone: v.phone.trim() || null, responsible: v.responsible || null, activateDays: v.activate ? Number(v.days) : null },
      'admin.students.added', { name: v.name.trim() });
    setRes(r);
    if (r.ok) onClose();
  };
  return (
    <Modal open onClose={onClose} title={t('admin.students.addTitle')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button><Button variant="primary" onClick={submit} data-testid="add-student-submit">{t('admin.students.add')}</Button></>}>
      <div className="ad-stack">
        <TextField label={t('admin.students.name')} required value={v.name} name="name" onChange={(e: Change) => setV({ ...v, name: e.currentTarget.value })} error={nameErr ?? fieldError(res, 'name', t)} maxLength={120} />
        <TextField label={t('admin.students.email')} required type="email" dir="ltr" value={v.email} name="email" onChange={(e: Change) => setV({ ...v, email: e.currentTarget.value })} error={emailErr ?? fieldError(res, 'email', t)} />
        <TextField label={t('admin.students.phone')} hint={t('admin.students.phoneHint')} dir="ltr" inputMode="tel" value={v.phone} name="phone" onChange={(e: Change) => setV({ ...v, phone: e.currentTarget.value })} error={fieldError(res, 'phone', t)} />
        <Select label={t('admin.students.responsible')} value={v.responsible} name="responsible" placeholder={t('admin.common.unassigned')} options={staffOpts} onChange={(e: Change) => setV({ ...v, responsible: e.currentTarget.value })} />
        <Checkbox label={t('admin.students.activateNow')} checked={v.activate} disabled={!canActivate} onChange={(e: ChangeEvent<HTMLInputElement>) => setV({ ...v, activate: e.currentTarget.checked })} name="activate" />
        {!canActivate && <p className="ad-small ad-muted">{t('admin.perm.missing', { perm: t('admin.perms.subscriptions.manage') })}</p>}
        {v.activate && (
          <Select label={t('admin.sub.durationDays')} value={v.days} name="days" onChange={(e: Change) => setV({ ...v, days: e.currentTarget.value })}
            options={PRESET_DAYS.map((d) => ({ value: String(d), label: t('admin.sub.daysN', { n: d }) }))} />
        )}
        <p className="ad-small ad-muted">{t('admin.students.addNote')}</p>
      </div>
    </Modal>
  );
}

export function StudentsPage() {
  const { t, tx, day, staffName } = useAdminText();
  const { state, now } = useAdmin();
  const product = useProductMode();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | StudentStatus>('all');
  const [adding, setAdding] = useState(false);
  const soon = Math.max(...state.settings.reminderDays);
  const rows = useMemo(() => state.students
    .filter((s) => status === 'all' || s.status === status)
    .filter((s) => !q.trim() || `${tx(s.name)} ${s.email} ${s.phone ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [state.students, q, status, tx]);
  const subOf = (id: string) => state.subscriptions.find((s) => s.studentId === id && s.status !== 'deactivated') ?? state.subscriptions.find((s) => s.studentId === id);
  const { DeletionRequests } = useAdminMode(); // Phase 11D, product only

  return (
    <AdminPage title={t('admin.nav.students')} description={t('admin.students.desc')} badge={<SimTag />}
      actions={<PermButton perm="users.create" variant="primary" icon="plus" onClick={() => setAdding(true)} data-testid="add-student">{t('admin.students.add')}</PermButton>}>
      {DeletionRequests && <DeletionRequests />}
      <div className="ad-filters">
        <TextField label={t('admin.common.search')} hint={t('admin.students.searchHint')} type="search" value={q} name="q" onChange={(e: Change) => setQ(e.currentTarget.value)} />
        <Select label={t('admin.common.status')} value={status} name="status" onChange={(e: Change) => setStatus(e.currentTarget.value as 'all' | StudentStatus)}
          options={[{ value: 'all', label: t('admin.common.all') }, ...(['active', 'pending', 'suspended'] as const).map((s) => ({ value: s, label: t(`admin.students.status.${s}`) }))]} />
      </div>
      <Table caption={t('admin.students.caption', { n: rows.length })} rowKey={(r) => r.id} rows={rows}
        empty={<EmptyState title={t('admin.common.noResults')} description={t('admin.common.noResultsDesc')} icon="search" />}
        columns={[
          { key: 'name', header: t('admin.students.name'), render: (r) => (
            <span className="ad-cell-main"><a href={adminHref('students', r.id)}>{tx(r.name)}</a>{r.linked && <Badge tone="brand">{t('admin.students.linked')}</Badge>}</span>
          ) },
          { key: 'email', header: t('admin.students.email'), render: (r) => <span dir="ltr">{r.email}</span> },
          { key: 'status', header: t('admin.students.account'), render: (r) => <StudentStatusBadge status={r.status} /> },
          { key: 'sub', header: t('admin.nav.subscriptions'), render: (r) => { const s = subOf(r.id); return s ? <SubBadge view={subView(s, now, soon)} /> : '—'; } },
          { key: 'created', header: t('admin.students.created'), render: (r) => `${day(r.createdAt)} · ${staffName(r.createdBy)}` },
        ]} />
      {adding && <AddStudentDialog onClose={() => setAdding(false)} />}
      {!product && !state.students.some((s) => s.id === LINKED_STUDENT) && (
        <p className="ad-small ad-muted" data-testid="linked-hint">{t('admin.students.linkedHint')} <a href="#login">{t('admin.students.linkedHintLink')}</a></p>
      )}
    </AdminPage>
  );
}

function SuspendDialog({ st, onClose }: { st: Student; onClose: () => void }) {
  const { t, tx } = useAdminText();
  const run = useRun();
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title={t('admin.students.suspendTitle', { name: tx(st.name) })}
      footer={<><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button>
        <Button variant="danger" data-testid="suspend-confirm" onClick={() => { if (run({ type: 'student.suspend', id: st.id, reason }, 'admin.students.suspended', { name: tx(st.name) }).ok) onClose(); }}>{t('admin.students.suspend')}</Button></>}>
      <div className="ad-stack">
        <p>{t('admin.students.suspendBody')}</p>
        <TextArea label={t('admin.students.reason')} hint={t('admin.students.reasonHint')} value={reason} onChange={(e: Change) => setReason(e.currentTarget.value)} rows={2} maxLength={300} name="reason" />
      </div>
    </Modal>
  );
}

/** Permanent deletion: owner only, two confirmations (Phase 0 §2.3). */
function DeleteDialog({ st, onClose }: { st: Student; onClose: () => void }) {
  const { t, tx } = useAdminText();
  const run = useRun();
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState('');
  const [res, setRes] = useState<DispatchResult | null>(null);
  const confirm = () => {
    const r = run({ type: 'student.delete', id: st.id, confirmEmail: typed }, 'admin.students.deleted', { name: tx(st.name) });
    setRes(r);
    if (r.ok) { onClose(); window.location.hash = adminHref('students'); }
  };
  return (
    <Modal open onClose={onClose} title={t('admin.students.deleteTitle', { name: tx(st.name) })}
      footer={step === 1
        ? <><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button><Button variant="danger" onClick={() => setStep(2)} data-testid="delete-step1">{t('admin.students.deleteContinue')}</Button></>
        : <><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button><Button variant="danger" onClick={confirm} data-testid="delete-confirm"
          disabledReason={typed.trim().toLowerCase() !== st.email ? t('admin.students.deleteTypeReason') : undefined}>{t('admin.students.deleteFinal')}</Button></>}>
      {step === 1 ? (
        <div className="ad-stack"><ErrorState title={t('admin.students.deleteWarnTitle')} description={t('admin.students.deleteWarn')} /></div>
      ) : (
        <div className="ad-stack">
          <p>{t('admin.students.deleteType', { email: st.email })}</p>
          <TextField label={t('admin.students.email')} dir="ltr" value={typed} onChange={(e: Change) => setTyped(e.currentTarget.value)} name="confirmEmail" error={fieldError(res, 'confirmEmail', t)} autoComplete="off" />
        </div>
      )}
    </Modal>
  );
}

/**
 * Account card only (Phase 0 §5.3): no courses, notes, files, grades or AI chats are ever
 * shown here. Opening the page records an "admin access" entry in the audit log.
 */
export function StudentDetail({ id }: { id: string }) {
  const { StudentStorage, StudentAvatar, StudentAi, StudentPhone, StudentExceptional, StudentDeletionStart, SubReduce, StudentFree } = useAdminMode();
  const { t, tx, when, day, staffName, fmt } = useAdminText();
  const { state, now, dispatch, actorId, can } = useAdmin();
  const product = useProductMode(); // Phase 2: deletion waits for D-08
  const run = useRun();
  const st = state.students.find((s) => s.id === id);
  const [dialog, setDialog] = useState<'suspend' | 'delete' | 'newSub' | null>(null);
  const logged = useRef<string>('');
  const soon = Math.max(...state.settings.reminderDays);

  useEffect(() => {
    const key = `${id}|${actorId}`;
    if (st && logged.current !== key) { logged.current = key; dispatch({ type: 'student.open', id }); }
  }, [id, actorId, st, dispatch]);

  if (!st) {
    return <AdminPage title={t('admin.students.notFound')}><EmptyState title={t('admin.students.notFound')} description={t('admin.students.notFoundDesc')} icon="users"
      action={<a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref('students')}><span className="ui-btn__label">{t('admin.students.back')}</span></a>} /></AdminPage>;
  }
  const subs = state.subscriptions.filter((s) => s.studentId === st.id);
  const current = subs.find((s) => s.status !== 'deactivated');
  const tickets = state.tickets.filter((k) => k.studentId === st.id);
  const staffOpts = state.staff.filter((s) => s.active).map((s) => ({ value: s.id, label: tx(s.name) }));

  return (
    <AdminPage title={tx(st.name)} badge={<><StudentStatusBadge status={st.status} />{st.linked && <Badge tone="brand">{t('admin.students.linked')}</Badge>}</>}
      description={t('admin.students.detailDesc')}
      actions={<a className="ui-btn ui-btn--ghost ui-btn-link" href={adminHref('students')}><span className="ui-btn__label">{t('admin.students.back')}</span></a>}>
      {st.linked && <p className="ad-callout" data-testid="linked-note">{t('admin.students.linkedNote')}</p>}
      <div className="ad-grid">
        <Card title={t('admin.students.card')} headingLevel={2} data-testid="account-card">
          <dl className="ad-dl">
            <dt>{t('admin.students.name')}</dt><dd>{tx(st.name)}</dd>
            <dt>{t('admin.students.email')}</dt><dd dir="ltr">{st.email}</dd>
            <dt>{t('admin.students.phone')}</dt>{StudentPhone ? <dd><StudentPhone studentId={st.id} phone={st.phone} /></dd> : <dd dir="ltr">{st.phone ?? '—'}</dd>}
            <dt>{t('admin.students.account')}</dt><dd><StudentStatusBadge status={st.status} />{st.suspensionReason ? ` ${tx(st.suspensionReason)}` : ''}</dd>
            <dt>{t('admin.nav.subscriptions')}</dt><dd>{current ? <SubBadge view={subView(current, now, soon)} /> : t('admin.students.noSub')}</dd>
            <dt>{t('admin.students.created')}</dt><dd>{day(st.createdAt)} · {staffName(st.createdBy)}</dd>
            <dt>{t('admin.students.responsible')}</dt><dd>{staffName(st.responsible)}</dd>
            {!StudentStorage && <><dt>{t('admin.students.storage')}</dt><dd>{t('admin.students.mb', { n: formatNumber(st.storageMb, fmt) })}</dd></>}
            <dt>{t('admin.students.lastActive')}</dt><dd>{when(st.lastActiveAt)}</dd>
          </dl>
          <p className="ad-small ad-muted" data-testid="privacy-note">{t('admin.students.privacy')}</p>
        </Card>
        {StudentAvatar && <StudentAvatar studentId={st.id} />}
        {StudentStorage && <StudentStorage studentId={st.id} />}
        {StudentAi && <StudentAi studentId={st.id} />}
        {StudentExceptional && <StudentExceptional studentId={st.id} />}
        <Card title={t('admin.students.manage')} headingLevel={2}>
          <div className="ad-stack">
            <div className="ad-actions">
              {st.status === 'suspended'
                ? <PermButton perm="users.suspend" variant="primary" onClick={() => run({ type: 'student.reactivate', id: st.id }, 'admin.students.reactivated', { name: tx(st.name) })} data-action="reactivate">{t('admin.students.reactivate')}</PermButton>
                : <PermButton perm="users.suspend" variant="secondary" onClick={() => setDialog('suspend')} data-action="suspend">{t('admin.students.suspend')}</PermButton>}
              {StudentDeletionStart ? <StudentDeletionStart studentId={st.id} /> : (
                <PermButton perm="users.delete" variant="danger" icon="trash" onClick={() => setDialog('delete')} data-action="delete"
                  reason={product ? t('product.admin.deleteLater') : st.linked ? t('admin.students.linkedNoDelete') : null}>{t('admin.students.delete')}</PermButton>
              )}
            </div>
            <Select label={t('admin.students.responsible')} value={st.responsible ?? ''} placeholder={t('admin.common.unassigned')} options={staffOpts} name="responsible"
              disabled={!can('users.create')} disabledReason={!can('users.create') ? t('admin.perm.missing', { perm: t('admin.perms.users.create') }) : undefined}
              onChange={(e: Change) => run({ type: 'student.responsible', id: st.id, staffId: e.currentTarget.value || null }, 'admin.students.responsibleSaved')} />
          </div>
        </Card>
      </div>
      <Card title={t('admin.students.subTitle')} headingLevel={2}
        actions={!current ? <PermButton perm="subscriptions.manage" size="sm" variant="primary" icon="plus" onClick={() => setDialog('newSub')}>{t('admin.sub.act.create')}</PermButton> : undefined}>
        {current ? (
          <div className="ad-stack">
            <p>{t('admin.sub.endsAt', { date: when(current.expiresAt, 'long') })} · {t('admin.sub.daysN', { n: formatNumber(current.durationDays, fmt) })}</p>
            {current.adminNotes && <p className="ad-small"><strong>{t('admin.sub.adminNotes')}:</strong> {tx(current.adminNotes)}</p>}
            <SubActions sub={current} />
            {/* Phase 13L, product only: take days off a running subscription */}
            {SubReduce && current.status === 'active' && current.expiresAt && new Date(current.expiresAt).getTime() > Date.now()
              && <SubReduce subId={current.id} expiresAt={current.expiresAt} />}
          </div>
        ) : <EmptyState title={t('admin.students.noSub')} description={t('admin.students.noSubDesc')} icon="ticket" />}
        {/* Phase 13M-1, product only: the free plan for this student */}
        {StudentFree && <div className="ad-history"><StudentFree studentId={st.id} /></div>}
        {subs.map((s) => <div key={s.id} className="ad-history"><SubHistory subId={s.id} /></div>)}
      </Card>
      <Card title={t('admin.students.tickets')} headingLevel={2}>
        {tickets.length ? (
          <ul className="ad-list">{tickets.map((k) => <li key={k.id}><a href={adminHref('support', k.id)}>{tx(k.subject)}</a> <Badge>{t(`admin.support.status.${k.status}`)}</Badge></li>)}</ul>
        ) : <p className="ad-muted">{t('admin.students.noTickets')}</p>}
      </Card>
      {dialog === 'suspend' && <SuspendDialog st={st} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDialog st={st} onClose={() => setDialog(null)} />}
      {dialog === 'newSub' && <NewSubDialog studentId={st.id} onClose={() => setDialog(null)} />}
    </AdminPage>
  );
}

function NewSubDialog({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const { t, studentName } = useAdminText();
  const run = useRun();
  const [days, setDays] = useState('30');
  const [note, setNote] = useState('');
  return (
    <Modal open onClose={onClose} title={t('admin.sub.dialog.create', { name: studentName(studentId) })}
      footer={<><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button>
        <Button variant="primary" onClick={() => { if (run({ type: 'sub.create', studentId, durationDays: Number(days), note }, 'admin.sub.done.create', { name: studentName(studentId) }).ok) onClose(); }}>{t('admin.sub.act.create')}</Button></>}>
      <div className="ad-stack">
        <p className="ad-muted">{t('admin.sub.explain.create')}</p>
        <Select label={t('admin.sub.durationDays')} value={days} name="days" onChange={(e: Change) => setDays(e.currentTarget.value)} options={PRESET_DAYS.map((d) => ({ value: String(d), label: t('admin.sub.daysN', { n: d }) }))} />
        <TextArea label={t('admin.sub.noteOptional')} value={note} onChange={(e: Change) => setNote(e.currentTarget.value)} rows={2} name="note" />
      </div>
    </Modal>
  );
}
