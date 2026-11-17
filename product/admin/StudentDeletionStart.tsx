import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button, Modal, TextArea, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { formatNumber } from '../../src/lib/format';
import { useApp } from '../../src/i18n/I18nProvider';
import { useProductAuth } from '../auth/ProductAuth';
import { GRACE_DAYS, reasonOk, startDeletionFor } from '../privacy/api';
import '../privacy/privacy.css';

/**
 * Phase 11H (decision D): on a student's page, staff holding users.delete may start the deletion
 * request for the student (e.g. the student asked on WhatsApp). It is exactly the student's own path:
 * 14 days in which the STUDENT can cancel it, then an approval from «Account deletion requests».
 * Nothing is deleted now. The written reason is shown to the student and kept in the audit log.
 * Replaces, in the product only, the old disabled «Delete» button of the student's page.
 */
const D = 'product.admin.deletions';

export function StudentDeletionStart({ studentId }: { studentId: string }) {
  const { t } = useAdminText();
  const { fmt } = useApp();
  const { can, state } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const st = state.students.find((s) => s.id === studentId);
  const allowed = can('users.delete');

  const start = async () => {
    setBusy(true);
    try {
      await startDeletionFor(client, studentId, reason);
      toast.show(t(`${D}.started`, { days: formatNumber(GRACE_DAYS, fmt) }), 'success');
      setOpen(false); setReason('');
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      toast.show(t(m === 'state:open' ? `${D}.errOpen` : m === 'mfa_required' ? `${D}.errMfa` : m === 'forbidden' ? `${D}.errForbidden`
        : m === 'forbidden:staff' ? `${D}.errStaff` : m === 'invalid:reason' ? `${D}.reasonShort` : `${D}.errStart`), 'error');
    } finally { setBusy(false); }
  };

  return (
    <>
      <Button variant="danger" icon="trash" onClick={() => { setOpen(true); setReason(''); }} data-action="delete" data-testid="deletion-start"
        disabledReason={!allowed ? t('admin.perm.missing', { perm: t('admin.perms.users.delete') }) : st?.linked ? t('admin.students.linkedNoDelete') : undefined}>
        {t(`${D}.start`)}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${D}.startTitle`)}
        footer={<>
          <Button onClick={() => setOpen(false)}>{t(`${D}.back`)}</Button>
          <Button variant="danger" loading={busy} onClick={start} data-testid="deletion-start-confirm"
            disabledReason={!reasonOk(reason) ? t(`${D}.reasonShort`) : undefined}>{t(`${D}.startConfirm`)}</Button>
        </>}>
        <div className="md-stack">
          <p>{t(`${D}.startBody`, { days: formatNumber(GRACE_DAYS, fmt) })}</p>
          <TextArea label={t(`${D}.reasonLabel`)} hint={t(`${D}.startHint`)} name="start-reason" value={reason} maxLength={500} rows={3}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setReason(e.currentTarget.value)} data-testid="deletion-start-reason" />
        </div>
      </Modal>
    </>
  );
}
