import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Modal, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { rules } from '../../src/lib/validation';
import { whatsappUrl } from '../../src/lib/whatsapp';
import { useProductAuth } from '../auth/ProductAuth';

const P = 'product.admin.studentPhone';

/**
 * Phase 13J (owner, 2026-11-27): the student's WhatsApp number on her card. Anyone who sees the card
 * gets a chat link; staff holding users.create can set or clear the number (admin_student_whatsapp_set:
 * cleaned like at sign-up, written to the audit log). The student can also set it herself.
 */
export function StudentPhone({ studentId, phone }: { studentId: string; phone: string | null }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const { can, reset } = useAdmin();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const chat = phone ? whatsappUrl(phone, '') : null;
  const save = async (value: string) => {
    const bad = rules.intlPhone()(value, {});
    if (bad) { setError(t(bad.key, bad.vars)); return; }
    setError(undefined);
    setBusy(true);
    const { error: e } = await client.rpc('admin_student_whatsapp_set', { p_student: studentId, p_whatsapp: value.trim() || null });
    setBusy(false);
    if (e) { toast.show(t(`${P}.failed`), 'error'); return; }
    toast.show(t(value.trim() ? `${P}.saved` : `${P}.cleared`), 'success');
    setOpen(false);
    reset(); // the card reloads with the new number (the audit log shows the change)
  };
  return (
    <span className="ad-actions" data-testid="student-phone" data-phone={phone ?? ''}>
      {phone ? <span dir="ltr">{phone}</span> : <span>—</span>}
      {chat && <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={chat} target="_blank" rel="noopener noreferrer" data-testid="student-phone-chat"><span className="ui-btn__label">{t(`${P}.chat`)}</span></a>}
      {can('users.create') && (
        <Button size="sm" variant="ghost" onClick={() => { setText(phone ?? ''); setError(undefined); setOpen(true); }} data-testid="student-phone-edit">
          {t(phone ? `${P}.edit` : `${P}.add`)}</Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${P}.title`)}
        footer={<>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('admin.common.cancel')}</Button>
          {phone && <Button variant="ghost" loading={busy} onClick={() => { void save(''); }} data-testid="student-phone-clear">{t(`${P}.clear`)}</Button>}
          <Button variant="primary" loading={busy} onClick={() => { void save(text); }} data-testid="student-phone-save">{t(`${P}.save`)}</Button>
        </>}>
        <TextField name="student-whatsapp" type="tel" dir="ltr" inputMode="tel" label={t(`${P}.label`)} hint={t(`${P}.hint`)} value={text} error={error}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} />
      </Modal>
    </span>
  );
}
