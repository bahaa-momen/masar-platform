import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Badge, Button, Modal, Select, Table, TextArea, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { formatNumber } from '../../../lib/format';
import { MAX_DAYS, subView, type SubAction, type Subscription, type SubView } from '../model';
import { LINKED_SUB, useAdmin, type DispatchResult } from '../store';
import { adminHref } from '../nav';
import { AdminPage, PermButton, PRESET_DAYS, SubBadge, SimTag, fieldError, useAdminText, useRun } from '../ui';
import { useProductMode } from '../../../lib/productMode';
import { useAdminMode } from '../mode';
import { useApp } from '../../../i18n/I18nProvider';

type Kind = Exclude<SubAction, 'create'>;

/** Which actions make sense for a subscription in its current state (the reducer re-checks). */
export function actionsFor(view: SubView): Kind[] {
  switch (view) {
    case 'pending': return ['activate', 'suspend', 'deactivate', 'note'];
    case 'suspended': return ['activate', 'deactivate', 'note'];
    case 'deactivated': return ['note'];
    default: return ['renew', 'extend', 'suspend', 'deactivate', 'note'];
  }
}

const PERM: Record<Kind, 'subscriptions.manage' | 'subscriptions.renew'> = {
  activate: 'subscriptions.manage', renew: 'subscriptions.renew', extend: 'subscriptions.renew',
  suspend: 'subscriptions.manage', deactivate: 'subscriptions.manage', note: 'subscriptions.manage',
};

/** Dialog for one subscription action. Durations are free (D-11: any length); no prices (D-11 pending). */
function SubActionDialog({ sub, kind, onClose }: { sub: Subscription; kind: Kind; onClose: () => void }) {
  const { t, tx, studentName, when } = useAdminText();
  const run = useRun();
  const [days, setDays] = useState(String(kind === 'extend' ? 7 : sub.durationDays || 30));
  const [note, setNote] = useState(kind === 'note' ? tx(sub.adminNotes) : '');
  const [res, setRes] = useState<DispatchResult | null>(null);
  // Pricing A (product only): a chosen plan sets the length; the database sets the price
  const { PlanPicker } = useAdminMode();
  const withPlan = Boolean(PlanPicker) && (kind === 'activate' || kind === 'renew');
  const [plan, setPlan] = useState<{ id: string; days: number; coupon?: string } | null>(null);
  const needsDays = (kind === 'activate' || kind === 'renew' || kind === 'extend') && !plan;
  const n = Number(days);
  const daysErr = needsDays && (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) ? t('admin.sub.daysRange', { max: MAX_DAYS }) : undefined;

  const submit = () => {
    if (daysErr) return;
    const name = studentName(sub.studentId);
    const planPart = plan ? { durationDays: plan.days, planId: plan.id, coupon: plan.coupon ?? '' } : { durationDays: n };
    const r = kind === 'activate' ? run({ type: 'sub.activate', id: sub.id, ...planPart, note }, 'admin.sub.done.activate', { name })
      : kind === 'renew' ? run({ type: 'sub.renew', id: sub.id, ...planPart, note }, 'admin.sub.done.renew', { name })
        : kind === 'extend' ? run({ type: 'sub.extend', id: sub.id, days: n, note }, 'admin.sub.done.extend', { name })
          : kind === 'suspend' ? run({ type: 'sub.suspend', id: sub.id, note }, 'admin.sub.done.suspend', { name })
            : kind === 'deactivate' ? run({ type: 'sub.deactivate', id: sub.id, note }, 'admin.sub.done.deactivate', { name })
              : run({ type: 'sub.note', id: sub.id, note }, 'admin.sub.done.note', { name });
    setRes(r);
    if (r.ok) onClose();
  };

  return (
    <Modal open onClose={onClose} title={t(`admin.sub.dialog.${kind}`, { name: studentName(sub.studentId) })}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button>
        <Button variant={kind === 'deactivate' || kind === 'suspend' ? 'danger' : 'primary'} onClick={submit} data-testid="sub-confirm">{t(`admin.sub.act.${kind}`)}</Button>
      </>}>
      <div className="ad-stack">
        <p className="ad-muted">{t(`admin.sub.explain.${kind}`)}</p>
        <p className="ad-small">{t('admin.sub.currentEnd', { date: when(sub.expiresAt, 'long') })}</p>
        {withPlan && PlanPicker && <PlanPicker subId={sub.id} value={plan?.id ?? null} onChange={setPlan} />}
        {needsDays && (
          <>
            <TextField label={t(kind === 'extend' ? 'admin.sub.extendDays' : 'admin.sub.durationDays')} inputMode="numeric" value={days}
              onChange={(e: Change) => setDays(e.currentTarget.value.replace(/[^\d]/g, ''))} error={daysErr ?? fieldError(res, kind === 'extend' ? 'days' : 'durationDays', t)} required name="days" />
            <div className="ad-presets" role="group" aria-label={t('admin.sub.presets')}>
              {PRESET_DAYS.map((d) => <Button key={d} size="sm" variant={String(d) === days ? 'primary' : 'secondary'} onClick={() => setDays(String(d))}>{t('admin.sub.daysN', { n: d })}</Button>)}
            </div>
          </>
        )}
        <TextArea label={t(kind === 'note' ? 'admin.sub.adminNotes' : 'admin.sub.noteOptional')} value={note} onChange={(e: Change) => setNote(e.currentTarget.value)} rows={3} maxLength={1000} name="note" />
        {kind !== 'note' && !withPlan && <p className="ad-small ad-muted">{t('admin.sub.noPrices')}</p>}
      </div>
    </Modal>
  );
}

/** Action buttons for one subscription, with the reason when an action is unavailable. */
export function SubActions({ sub, compact }: { sub: Subscription; compact?: boolean }) {
  const { t } = useAdminText();
  const { now, state } = useAdmin();
  const [open, setOpen] = useState<Kind | null>(null);
  const view = subView(sub, now, Math.max(...state.settings.reminderDays));
  const list = actionsFor(view);
  const linked = sub.id === LINKED_SUB;
  return (
    <div className={compact ? 'ad-actions ad-actions--compact' : 'ad-actions'}>
      {list.map((k) => (
        <PermButton key={k} perm={PERM[k]} size="sm" variant={k === 'renew' || k === 'activate' ? 'primary' : 'secondary'}
          reason={linked && (k === 'suspend' || k === 'deactivate') ? t('admin.sub.linkedNoSuspend') : null}
          onClick={() => setOpen(k)} data-action={k}>{t(`admin.sub.act.${k}`)}</PermButton>
      ))}
      {open && <SubActionDialog sub={sub} kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** subscription_events for one subscription, newest first. */
export function SubHistory({ subId }: { subId: string }) {
  const { t, tx, when, staffName } = useAdminText();
  const { fmt } = useApp();
  const { state } = useAdmin();
  const rows = state.events.filter((e) => e.subscriptionId === subId).slice().reverse();
  // Pricing A (product only): the plan and the amount agreed, when any row has them
  const priced = rows.some((r) => r.amount != null);
  return (
    <Table caption={t('admin.sub.historyCaption')} rowKey={(r) => r.id} rows={rows}
      empty={<EmptyState title={t('admin.sub.historyEmpty')} description={t('admin.sub.historyEmptyDesc')} icon="log" />}
      columns={[
        { key: 'at', header: t('admin.common.when'), render: (r) => when(r.at) },
        { key: 'action', header: t('admin.common.action'), render: (r) => t(`admin.sub.act.${r.action}`) },
        { key: 'old', header: t('admin.sub.oldEnd'), render: (r) => when(r.oldExpiresAt) },
        { key: 'new', header: t('admin.sub.newEnd'), render: (r) => when(r.newExpiresAt) },
        ...(priced ? [{ key: 'plan', header: t('product.pricing.history.plan'), render: (r: typeof rows[number]) => (r.amount != null ? `${tx(r.planName ?? '')} · ${t('product.pricing.price', { n: formatNumber(r.amount, fmt, Number.isInteger(r.amount) ? 0 : 2) })}` : '—') }] : []),
        { key: 'by', header: t('admin.common.by'), render: (r) => staffName(r.actorId) },
        { key: 'note', header: t('admin.common.note'), render: (r) => r.note || '—' },
      ]} />
  );
}

const FILTERS: Array<'all' | SubView> = ['all', 'active', 'expiring', 'readOnly', 'locked', 'pending', 'suspended', 'deactivated'];

export function SubscriptionsPage() {
  const { t, tx, when, staffName, fmt } = useAdminText();
  const { state, now, actorId } = useAdmin();
  const product = useProductMode();
  const { PaymentRequests, SubReduce } = useAdminMode(); // Phase 13K / 13L, product only
  const [filter, setFilter] = useState<'all' | SubView>('all');
  // Phase 10A (Q-78 a), product only: "my students" = those whose responsible supervisor is me
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  const [managing, setManaging] = useState<string | null>(null);
  const soon = Math.max(...state.settings.reminderDays);

  const rows = useMemo(() => state.subscriptions
    .map((s) => ({ s, view: subView(s, now, soon), st: state.students.find((x) => x.id === s.studentId) }))
    .filter((r) => r.st && (filter === 'all' || r.view === filter) && (!mine || r.st.responsible === actorId))
    .filter((r) => !q.trim() || `${tx(r.st!.name)} ${r.st!.email}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.s.expiresAt ?? '9').localeCompare(b.s.expiresAt ?? '9')), [state, now, soon, filter, q, tx, mine, actorId]);

  const managed = managing ? state.subscriptions.find((x) => x.id === managing) ?? null : null;
  const managedStudent = managed ? state.students.find((x) => x.id === managed.studentId) : null;
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: 0 };
    state.subscriptions.forEach((s) => { const v = subView(s, now, soon); c[v] = (c[v] ?? 0) + 1; c.all++; });
    return c;
  }, [state.subscriptions, now, soon]);

  return (
    <AdminPage title={t('admin.nav.subscriptions')} description={t('admin.sub.desc', { days: soon })} badge={<SimTag />}>
      {PaymentRequests && <PaymentRequests />}
      <div className="ad-filters">
        <Select label={t('admin.sub.filter')} value={filter} onChange={(e: Change) => setFilter(e.currentTarget.value as 'all' | SubView)} name="filter"
          options={FILTERS.map((f) => ({ value: f, label: `${f === 'all' ? t('admin.common.all') : t(`admin.sub.view.${f}`)} (${formatNumber(counts[f] ?? 0, fmt)})` }))} />
        <TextField label={t('admin.common.search')} type="search" value={q} onChange={(e: Change) => setQ(e.currentTarget.value)} name="q" />
        {product && (
          <Select label={t('admin.sub.whose')} value={mine ? 'mine' : 'all'} onChange={(e: Change) => setMine(e.currentTarget.value === 'mine')} name="whose"
            options={[{ value: 'all', label: t('admin.sub.whoseAll') }, { value: 'mine', label: t('admin.sub.whoseMine') }]} />
        )}
      </div>
      <p className="ad-small ad-muted">{t('admin.sub.d04', { hours: 72 })}</p>
      <Table caption={t('admin.sub.caption')} rowKey={(r) => r.s.id} rows={rows}
        empty={<EmptyState title={t('admin.common.noResults')} description={t('admin.common.noResultsDesc')} icon="search" />}
        columns={[
          { key: 'student', header: t('admin.common.student'), render: (r) => (
            <span className="ad-cell-main"><a href={adminHref('students', r.st!.id)}>{tx(r.st!.name)}</a>{r.st!.linked && <Badge tone="brand">{t('admin.students.linked')}</Badge>}</span>
          ) },
          { key: 'status', header: t('admin.common.status'), render: (r) => <SubBadge view={r.view} /> },
          { key: 'act', header: t('admin.common.actions'), render: (r) => (
            <Button size="sm" variant="secondary" icon="settings" onClick={() => setManaging(r.s.id)} data-manage={r.s.id}>{t('admin.sub.manage')}</Button>
          ) },
          { key: 'end', header: t('admin.sub.end'), render: (r) => when(r.s.expiresAt) },
          { key: 'dur', header: t('admin.sub.duration'), render: (r) => t('admin.sub.daysN', { n: formatNumber(r.s.durationDays, fmt) }) },
          { key: 'by', header: t('admin.sub.managedBy'), render: (r) => staffName(r.s.managedBy) },
        ]} />
      {managed && managedStudent && (
        <Modal open onClose={() => setManaging(null)} title={t('admin.sub.manageTitle', { name: tx(managedStudent.name) })}>
          <div className="ad-stack" data-testid="sub-manage">
            <p className="ad-cell-main"><SubBadge view={subView(managed, now, soon)} /> {t('admin.sub.endsAt', { date: when(managed.expiresAt, 'long') })}</p>
            {managed.adminNotes && <p className="ad-small"><strong>{t('admin.sub.adminNotes')}:</strong> {tx(managed.adminNotes)}</p>}
            <SubActions sub={managed} />
            {SubReduce && ['active', 'expiring'].includes(subView(managed, now, soon)) && <SubReduce subId={managed.id} expiresAt={managed.expiresAt} />}
            <SubHistory subId={managed.id} />
          </div>
        </Modal>
      )}
    </AdminPage>
  );
}
