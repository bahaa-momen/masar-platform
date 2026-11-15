import type { ChangeEvent } from 'react';
import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Badge, Card, Checkbox, Select, Table, TextArea, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { cx } from '../../../lib/cx';
import { permissionsOf, type TicketStatus } from '../model';
import { useAdmin, type DispatchResult } from '../store';
import { adminHref } from '../nav';
import { useAdminMode } from '../mode';
import { AdminPage, PermButton, SimTag, fieldError, useAdminText, useRun } from '../ui';

const STATUSES: TicketStatus[] = ['open', 'pending', 'resolved', 'closed'];
const TONE: Record<TicketStatus, 'warning' | 'brand' | 'success' | 'neutral'> = { open: 'warning', pending: 'brand', resolved: 'success', closed: 'neutral' };
export function TicketBadge({ status }: { status: TicketStatus }) {
  const { t } = useAdminText();
  return <Badge tone={TONE[status]}>{t(`admin.support.status.${status}`)}</Badge>;
}

export function SupportPage() {
  const { t, tx, when, staffName, studentName } = useAdminText();
  const { state, me } = useAdmin();
  const { TicketCategories } = useAdminMode();
  const [status, setStatus] = useState<'all' | 'active' | TicketStatus>('active');
  const [who, setWho] = useState<'all' | 'mine' | 'none'>('all');
  const [q, setQ] = useState('');
  const rows = useMemo(() => state.tickets
    .filter((k) => status === 'all' || (status === 'active' ? k.status === 'open' || k.status === 'pending' : k.status === status))
    .filter((k) => who === 'all' || (who === 'mine' ? k.assignedTo === me?.id : !k.assignedTo))
    .filter((k) => !q.trim() || `${tx(k.subject)} ${studentName(k.studentId)}`.toLowerCase().includes(q.trim().toLowerCase()))
    .slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [state.tickets, status, who, q, me, tx, studentName]);
  return (
    <AdminPage title={t('admin.nav.support')} description={t('admin.support.desc')} badge={<SimTag />}>
      <div className="ad-filters">
        <Select label={t('admin.common.status')} value={status} name="status" onChange={(e: Change) => setStatus(e.currentTarget.value as typeof status)}
          options={[{ value: 'active', label: t('admin.support.activeOnly') }, { value: 'all', label: t('admin.common.all') }, ...STATUSES.map((s) => ({ value: s, label: t(`admin.support.status.${s}`) }))]} />
        <Select label={t('admin.support.assignee')} value={who} name="who" onChange={(e: Change) => setWho(e.currentTarget.value as typeof who)}
          options={[{ value: 'all', label: t('admin.common.all') }, { value: 'mine', label: t('admin.support.mine') }, { value: 'none', label: t('admin.common.unassigned') }]} />
        <TextField label={t('admin.common.search')} type="search" value={q} name="q" onChange={(e: Change) => setQ(e.currentTarget.value)} />
      </div>
      <Table caption={t('admin.support.caption', { n: rows.length })} rowKey={(r) => r.id} rows={rows}
        empty={<EmptyState title={t('admin.support.empty')} description={t('admin.common.noResultsDesc')} icon="help" />}
        columns={[
          { key: 'subject', header: t('admin.support.subject'), render: (r) => <a href={adminHref('support', r.id)}>{tx(r.subject)}</a> },
          { key: 'student', header: t('admin.common.student'), render: (r) => studentName(r.studentId) },
          { key: 'status', header: t('admin.common.status'), render: (r) => <TicketBadge status={r.status} /> },
          { key: 'assignee', header: t('admin.support.assignee'), render: (r) => staffName(r.assignedTo) },
          { key: 'updated', header: t('admin.support.updated'), render: (r) => when(r.updatedAt) },
        ]} />
      {TicketCategories && <TicketCategories />}
    </AdminPage>
  );
}

export function TicketDetail({ id }: { id: string }) {
  const { t, tx, when, staffName, studentName } = useAdminText();
  const { state, can } = useAdmin();
  const { TicketExtras } = useAdminMode();
  const run = useRun();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [res, setRes] = useState<DispatchResult | null>(null);
  const tk = state.tickets.find((k) => k.id === id);
  if (!tk) {
    return <AdminPage title={t('admin.support.notFound')}><EmptyState title={t('admin.support.notFound')} description={t('admin.support.notFoundDesc')} icon="help"
      action={<a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref('support')}><span className="ui-btn__label">{t('admin.support.back')}</span></a>} /></AdminPage>;
  }
  const thread = state.messages.filter((m) => m.ticketId === tk.id);
  const assignable = state.staff.filter((s) => s.active && permissionsOf(s).has('tickets.reply'));
  const closed = tk.status === 'closed';
  const send = () => {
    const r = run({ type: 'ticket.reply', id: tk.id, body, internal }, internal ? 'admin.support.noteSaved' : 'admin.support.replySent');
    setRes(r);
    if (r.ok) { setBody(''); setInternal(false); }
  };
  return (
    <AdminPage title={tx(tk.subject)} badge={<TicketBadge status={tk.status} />}
      description={t('admin.support.from', { name: studentName(tk.studentId), date: when(tk.createdAt) })}
      actions={<a className="ui-btn ui-btn--ghost ui-btn-link" href={adminHref('support')}><span className="ui-btn__label">{t('admin.support.back')}</span></a>}>
      <div className="ad-grid ad-grid--wide">
        <Card title={t('admin.support.thread')} headingLevel={2}>
          <ol className="ad-thread" data-testid="thread">
            {thread.map((m) => (
              <li key={m.id} className={cx('ad-msg', m.authorKind === 'staff' && 'is-staff', m.internal && 'is-internal')} data-internal={m.internal || undefined}>
                <p className="ad-msg__meta">
                  <strong>{m.authorKind === 'staff' ? staffName(m.authorId) : studentName(m.authorId)}</strong> · {when(m.at)}
                  {m.internal && <Badge tone="gold">{t('admin.support.internalBadge')}</Badge>}
                </p>
                <p className="ad-msg__body">{tx(m.body)}</p>
              </li>
            ))}
          </ol>
          <div className="ad-stack ad-composer">
            <TextArea label={t(internal ? 'admin.support.noteLabel' : 'admin.support.replyLabel')} value={body} onChange={(e: Change) => setBody(e.currentTarget.value)} rows={3} maxLength={4000} name="body"
              error={fieldError(res, 'body', t)} disabled={closed || !can('tickets.reply')}
              disabledReason={closed ? t('admin.support.closedReason') : !can('tickets.reply') ? t('admin.perm.missing', { perm: t('admin.perms.tickets.reply') }) : undefined} />
            <Checkbox label={t('admin.support.internal')} checked={internal} onChange={(e: ChangeEvent<HTMLInputElement>) => setInternal(e.currentTarget.checked)} name="internal" disabled={closed || !can('tickets.reply')} />
            {internal && <p className="ad-small ad-muted">{t('admin.support.internalHint')}</p>}
            <div className="ad-actions">
              <PermButton perm="tickets.reply" variant="primary" icon="chat" onClick={send} reason={closed ? t('admin.support.closedReason') : !body.trim() ? t('admin.support.emptyReason') : null} data-testid="send-reply">
                {t(internal ? 'admin.support.saveNote' : 'admin.support.send')}
              </PermButton>
            </div>
          </div>
        </Card>
        <Card title={t('admin.support.manage')} headingLevel={2}>
          <div className="ad-stack">
            <Select label={t('admin.support.assignee')} value={tk.assignedTo ?? ''} placeholder={t('admin.common.unassigned')} name="assignee"
              options={assignable.map((s) => ({ value: s.id, label: tx(s.name) }))} disabled={!can('tickets.assign')}
              disabledReason={!can('tickets.assign') ? t('admin.perm.missing', { perm: t('admin.perms.tickets.assign') }) : undefined}
              onChange={(e: Change) => run({ type: 'ticket.assign', id: tk.id, staffId: e.currentTarget.value || null }, 'admin.support.assigned', { name: staffName(e.currentTarget.value || null) })} />
            <Select label={t('admin.common.status')} value={tk.status} name="ticketStatus" options={STATUSES.map((s) => ({ value: s, label: t(`admin.support.status.${s}`) }))}
              disabled={!can('tickets.reply')} disabledReason={!can('tickets.reply') ? t('admin.perm.missing', { perm: t('admin.perms.tickets.reply') }) : undefined}
              onChange={(e: Change) => run({ type: 'ticket.status', id: tk.id, status: e.currentTarget.value as TicketStatus }, 'admin.support.statusSaved')} />
            <p className="ad-small ad-muted">{t('admin.support.assignHint')}</p>
            <a href={adminHref('students', tk.studentId)}>{t('admin.support.openStudent')}</a>
            {TicketExtras && <TicketExtras ticketId={tk.id} />}
          </div>
        </Card>
      </div>
    </AdminPage>
  );
}

