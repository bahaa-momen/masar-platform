import { useState } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Modal, useToast } from '../../src/components/ui';
import type { Staff } from '../../src/features/admin/model';
import { txt } from '../../src/features/admin/model';
import { useProductAuth } from '../auth/ProductAuth';
import { adminApi } from './api';

/** P2-7: the owner resets a supervisor's / admin's two-step verification (server route, audited). */
export function StaffMfaReset({ staff }: { staff: Staff }) {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = txt(staff.name, settings.language);
  const confirm = async () => {
    setBusy(true);
    const { data } = await client.auth.getSession();
    const { error } = await adminApi(data.session?.access_token ?? '', `/api/admin/staff/${encodeURIComponent(staff.id)}/mfa-reset`, {});
    setBusy(false);
    setOpen(false);
    toast.show(error ? t('product.staff.mfaResetFailed') : t('product.staff.mfaResetDone', { name }), error ? 'error' : 'success');
  };
  return (
    <>
      <div className="ad-actions"><Button icon="shield" onClick={() => setOpen(true)} data-action="mfa-reset">{t('product.staff.mfaReset')}</Button></div>
      <Modal open={open} onClose={() => setOpen(false)} title={t('product.staff.mfaResetTitle')}
        footer={<>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('admin.common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={() => { void confirm(); }}>{t('product.staff.mfaResetConfirm')}</Button>
        </>}>
        <p>{t('product.staff.mfaResetBody', { name })}</p>
      </Modal>
    </>
  );
}
