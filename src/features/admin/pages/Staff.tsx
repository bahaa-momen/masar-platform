import type { Change } from '../ui';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, Modal, RadioGroup, Switch, Table, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { GRANTABLE, OWNER_ONLY, PENDING_DECISION, ROLE_DEFAULTS, permissionsOf, type PermKey, type Staff } from '../model';
import { useAdmin, type DispatchResult } from '../store';
import { adminHref } from '../nav';
import { AdminPage, SimTag, fieldError, useAdminText, useRun } from '../ui';
import { useAdminMode } from '../mode';

function AddStaffDialog({ onClose }: { onClose: () => void }) {
  const { t } = useAdminText();
  const run = useRun();
  const [v, setV] = useState({ name: '', email: '', role: 'supervisor' as 'admin' | 'supervisor' });
  const [res, setRes] = useState<DispatchResult | null>(null);
  const submit = () => {
    const r = run({ type: 'staff.create', ...v }, 'admin.staff.added', { name: v.name.trim() });
    setRes(r);
    if (r.ok) onClose();
  };
  return (
    <Modal open onClose={onClose} title={t('admin.staff.addTitle')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button><Button variant="primary" onClick={submit} data-testid="add-staff-submit">{t('admin.staff.add')}</Button></>}>
      <div className="ad-stack">
        <TextField label={t('admin.students.name')} required value={v.name} name="name" onChange={(e: Change) => setV({ ...v, name: e.currentTarget.value })} error={fieldError(res, 'name', t)} />
        <TextField label={t('admin.students.email')} required type="email" dir="ltr" value={v.email} name="email" onChange={(e: Change) => setV({ ...v, email: e.currentTarget.value })} error={fieldError(res, 'email', t)} />
        <RadioGroup legend={t('admin.staff.role')} name="role" value={v.role} onChange={(x) => setV({ ...v, role: x as 'admin' | 'supervisor' })}
          options={[{ value: 'supervisor', label: t('admin.roles.supervisor') }, { value: 'admin', label: t('admin.roles.admin') }]} />
        <p className="ad-small ad-muted">{t('admin.staff.addNote')}</p>
      </div>
    </Modal>
  );
}

export function StaffPage() {
  const { t, tx, day } = useAdminText();
  const { state } = useAdmin();
  const [adding, setAdding] = useState(false);
  return (
    <AdminPage title={t('admin.nav.staff')} description={t('admin.staff.desc')} badge={<SimTag />}
      actions={<Button variant="primary" icon="plus" onClick={() => setAdding(true)} data-testid="add-staff">{t('admin.staff.add')}</Button>}>
      <Table caption={t('admin.staff.caption')} rowKey={(r) => r.id} rows={state.staff}
        columns={[
          { key: 'name', header: t('admin.students.name'), render: (r) => <a href={adminHref('staff', r.id)}>{tx(r.name)}</a> },
          { key: 'role', header: t('admin.staff.role'), render: (r) => t(`admin.roles.${r.role}`) },
          { key: 'perms', header: t('admin.staff.effective'), render: (r) => t('admin.staff.permCount', { n: permissionsOf(r).size }) },
          { key: 'state', header: t('admin.common.status'), render: (r) => <Badge tone={r.active ? 'success' : 'neutral'}>{t(r.active ? 'admin.staff.active' : 'admin.staff.inactive')}</Badge> },
          { key: 'created', header: t('admin.students.created'), render: (r) => day(r.createdAt) },
        ]} />
      {adding && <AddStaffDialog onClose={() => setAdding(false)} />}
    </AdminPage>
  );
}

function PermissionMatrix({ st }: { st: Staff }) {
  const { t } = useAdminText();
  const { AccessPage } = useAdminMode(); // 11G: in the product D-05 is approved — exceptional access is the owner's alone, not "pending"
  const run = useRun();
  const role = st.role === 'owner' ? null : st.role;
  const effective = permissionsOf({ ...st, active: true });
  const keys = role ? [...new Set<PermKey>([...ROLE_DEFAULTS[role], ...GRANTABLE[role]])] : [];
  const [on, setOn] = useState<Set<PermKey>>(() => new Set(keys.filter((k) => effective.has(k))));
  const dirty = keys.some((k) => on.has(k) !== effective.has(k));
  if (!role) return <p className="ad-muted">{t('admin.staff.ownerAll')}</p>;
  const save = () => {
    const grants = keys.filter((k) => on.has(k) && !ROLE_DEFAULTS[role].includes(k));
    const denies = keys.filter((k) => !on.has(k) && ROLE_DEFAULTS[role].includes(k));
    run({ type: 'staff.permissions', id: st.id, grants, denies }, 'admin.staff.permsSaved');
  };
  const fixed = [...OWNER_ONLY, ...(Object.keys(PENDING_DECISION) as PermKey[])];
  return (
    <div className="ad-stack" data-testid="perm-matrix">
      <ul className="ad-perms">
        {keys.map((k) => (
          <li key={k} data-perm={k}>
            <Switch label={t(`admin.perms.${k}`)} checked={on.has(k)} onChange={(v) => setOn((s) => { const n = new Set(s); if (v) n.add(k); else n.delete(k); return n; })} />
            <span className="ad-small ad-muted">{ROLE_DEFAULTS[role].includes(k) ? t('admin.staff.byDefault') : t('admin.staff.grantable')}</span>
          </li>
        ))}
        {fixed.map((k) => (
          <li key={k} className="is-fixed" data-perm={k}>
            <span>{t(`admin.perms.${k}`)}</span>
            <Badge>{PENDING_DECISION[k] && !AccessPage ? t('admin.nav.pending', { id: PENDING_DECISION[k]! }) : t('admin.staff.ownerOnly')}</Badge>
          </li>
        ))}
      </ul>
      <div className="ad-actions">
        <Button variant="primary" onClick={save} disabledReason={!dirty ? t('admin.staff.noChanges') : undefined} data-testid="save-perms">{t('admin.staff.savePerms')}</Button>
        <Button variant="ghost" onClick={() => setOn(new Set(keys.filter((k) => effective.has(k))))} disabledReason={!dirty ? t('admin.staff.noChanges') : undefined}>{t('admin.staff.undo')}</Button>
      </div>
      <p className="ad-small ad-muted">{t('admin.staff.serverNote')}</p>
    </div>
  );
}

export function StaffDetail({ id }: { id: string }) {
  const { t, tx, day } = useAdminText();
  const { state, me } = useAdmin();
  const { StaffActions } = useAdminMode();
  const run = useRun();
  const st = state.staff.find((s) => s.id === id);
  // Re-mount the matrix when the stored permissions change (e.g. after saving or reset).
  const key = useMemo(() => (st ? `${st.grants.join()}|${st.denies.join()}|${st.role}` : ''), [st]);
  if (!st) {
    return <AdminPage title={t('admin.staff.notFound')}><EmptyState title={t('admin.staff.notFound')} icon="users"
      action={<a className="ui-btn ui-btn--secondary ui-btn-link" href={adminHref('staff')}><span className="ui-btn__label">{t('admin.staff.back')}</span></a>} /></AdminPage>;
  }
  const self = st.id === me?.id;
  return (
    <AdminPage title={tx(st.name)} badge={<Badge tone={st.active ? 'success' : 'neutral'}>{t(st.active ? 'admin.staff.active' : 'admin.staff.inactive')}</Badge>}
      description={`${t(`admin.roles.${st.role}`)} · ${st.email} · ${day(st.createdAt)}`}
      actions={<a className="ui-btn ui-btn--ghost ui-btn-link" href={adminHref('staff')}><span className="ui-btn__label">{t('admin.staff.back')}</span></a>}>
      <Card title={t('admin.staff.perms')} headingLevel={2}><PermissionMatrix key={key} st={st} /></Card>
      <Card title={t('admin.staff.account')} headingLevel={2}>
        <div className="ad-actions">
          <Button variant={st.active ? 'danger' : 'primary'} data-action="toggle-active"
            disabledReason={st.role === 'owner' ? t('admin.staff.ownerFixed') : self ? t('admin.staff.selfFixed') : undefined}
            onClick={() => run({ type: 'staff.active', id: st.id, active: !st.active }, st.active ? 'admin.staff.deactivated' : 'admin.staff.activated', { name: tx(st.name) })}>
            {t(st.active ? 'admin.staff.deactivate' : 'admin.staff.activate')}
          </Button>
        </div>
        <p className="ad-small ad-muted">{t('admin.staff.deactivateNote')}</p>
        {StaffActions && st.role !== 'owner' && !self && <StaffActions staff={st} />}
      </Card>
    </AdminPage>
  );
}
