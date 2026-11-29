import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button, TextArea, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * Phase 13L — "take days off" (owner, 2026-11-27 19:19): take days off a running subscription to correct a
 * mistake. subscriptions.manage only; a written reason is required; outside the income report. More days
 * than are left end it now and the student is back on the free plan. The database re-checks everything.
 */
const K = 'product.admin.reduce';

export function SubReduce({ subId, expiresAt }: { subId: string; expiresAt: string | null }) {
  const { t, when } = useAdminText();
  const { can, reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  if (!can('subscriptions.manage') || !expiresAt) return null;

  const n = Number(days.replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660)));
  const daysOk = Number.isInteger(n) && n >= 1 && n <= 3650;
  const noteOk = note.trim().length >= 3;
  const end = new Date(expiresAt);
  const newEnd = daysOk ? new Date(Math.max(end.getTime() - n * 86400000, Date.now())) : null;
  const ends = newEnd != null && newEnd.getTime() <= Date.now() + 1000;

  const submit = async () => {
    setTried(true);
    if (!daysOk || !noteOk || busy) return;
    setBusy(true);
    try {
      const { error } = await client.rpc('admin_sub_reduce', { p_sub: subId, p_days: n, p_note: note.trim() });
      if (error) throw error;
      toast.show(t(`${K}.done`), 'success');
      setOpen(false); setDays(''); setNote(''); setTried(false);
      reset();
    } catch (e) {
      const msg = String((e as { message?: string })?.message ?? '');
      toast.show(t(msg.includes('state') ? `${K}.errState` : msg.includes('forbidden') ? `${K}.errForbidden` : `${K}.errOther`), 'error');
    }
    setBusy(false);
  };

  if (!open) {
    return <div><Button size="sm" variant="secondary" icon="clock" onClick={() => setOpen(true)} data-testid="sub-reduce-open">{t(`${K}.open`)}</Button></div>;
  }
  return (
    <div className="ad-stack ad-callout" data-testid="sub-reduce">
      <p className="ad-small">{t(`${K}.explain`)}</p>
      <TextField name="reduce-days" dir="ltr" inputMode="numeric" label={t(`${K}.days`)} value={days} data-testid="sub-reduce-days"
        onChange={(e: ChangeEvent<HTMLInputElement>) => setDays(e.target.value.replace(/[^\d\u0660-\u0669]/g, ''))}
        error={tried && !daysOk ? t(`${K}.daysErr`) : undefined} />
      <TextArea name="reduce-note" label={t(`${K}.note`)} value={note} data-testid="sub-reduce-note"
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setNote(e.target.value)} error={tried && !noteOk ? t(`${K}.noteErr`) : undefined} />
      {newEnd && (
        <p className="ad-small" data-testid="sub-reduce-preview">
          {ends ? t(`${K}.endsNow`) : t(`${K}.newEnd`, { from: when(expiresAt, 'long'), to: when(newEnd.toISOString(), 'long') })}
        </p>
      )}
      <div className="ad-row-actions">
        <Button variant="danger" loading={busy} onClick={() => { void submit(); }} data-testid="sub-reduce-confirm">{t(`${K}.confirm`)}</Button>
        <Button variant="secondary" onClick={() => { setOpen(false); setTried(false); }}>{t('admin.common.cancel')}</Button>
      </div>
    </div>
  );
}
