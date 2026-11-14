import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Modal, TextField, useToast } from '../../src/components/ui';
import { formatNumber, localeTag } from '../../src/lib/format';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * Phase 6B — Q-41: the storage limit set by the owner.
 *   StorageQuotaSetting: the general limit (Settings, owner only).
 *   StudentStorage: one student's space as numbers only (used / limit) for staff with users.view,
 *   and, for the owner, her own limit (with an optional reason) or back to the general one.
 * Every change goes through an owner-only database function that writes the audit log.
 * Staff never see file names or contents (§34).
 */
const Q = 'product.admin.storage';
const MB = 1048576;
const gb = (mb: number) => Math.round((mb / 1024) * 100) / 100;
const toMb = (text: string): number | null => {
  const v = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(v) || v < 0.5 || v > 50) return null;
  return Math.round(v * 1024);
};

function useBytes() {
  const { fmt } = useApp();
  return (n: number) => {
    const g = n >= 1024 ** 3;
    return new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'unit', unit: g ? 'gigabyte' : 'megabyte', unitDisplay: 'short', maximumFractionDigits: 2 }).format(n / (g ? 1024 ** 3 : MB));
  };
}

export function StorageQuotaSetting() {
  const { t, fmt } = useApp();
  const { reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [mb, setMb] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error: e } = await client.rpc('admin_storage_settings');
    if (e) { setError(t(`${Q}.loadError`)); return; }
    const v = Number((data as { storage_quota_mb?: number } | null)?.storage_quota_mb ?? 2048);
    setMb(v); setText(String(gb(v)));
  }, [client, t]);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    const v = toMb(text);
    if (v === null) { setError(t(`${Q}.range`)); return; }
    setError(undefined); setBusy(true);
    const { error: e } = await client.rpc('admin_storage_default_set', { p_mb: v });
    setBusy(false);
    if (e) { toast.show(t(`${Q}.failed`), 'error'); return; }
    toast.show(t(`${Q}.savedDefault`, { gb: formatNumber(gb(v), fmt) }), 'success');
    await load();
    reset(); // the dashboard reloads (the audit log shows the change)
  };
  return (
    <div className="ad-stack" data-testid="storage-default" data-mb={mb ?? ''}>
      <TextField name="storage-default-gb" inputMode="decimal" dir="ltr" label={t(`${Q}.defaultLabel`)} hint={t(`${Q}.defaultHint`)} value={text} error={error}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} />
      <div className="ad-actions"><Button variant="primary" loading={busy} disabledReason={mb === null ? t(`${Q}.loading`) : undefined} onClick={() => { void save(); }} data-testid="storage-default-save">{t(`${Q}.save`)}</Button></div>
    </div>
  );
}

interface Info { used_bytes: number; quota_bytes: number; default_mb: number; custom_mb: number | null; reason: string | null }

export function StudentStorage({ studentId }: { studentId: string }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { can, reset } = useAdmin();
  const toast = useToast();
  const bytes = useBytes();
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const owner = can('settings.manage');
  const load = useCallback(async () => {
    const { data, error: e } = await client.rpc('admin_student_storage', { p_student: studentId });
    if (e) { setFailed(true); return; }
    setInfo(data as Info); setFailed(false);
  }, [client, studentId]);
  useEffect(() => { void load(); }, [load]);
  const set = async (mbValue: number | null) => {
    setBusy(true);
    const { error: e } = await client.rpc('admin_student_quota_set', { p_student: studentId, p_mb: mbValue, p_reason: mbValue === null ? null : reason });
    setBusy(false);
    if (e) { toast.show(t(`${Q}.failed`), 'error'); return; }
    toast.show(t(mbValue === null ? `${Q}.resetDone` : `${Q}.savedStudent`, { gb: formatNumber(gb(mbValue ?? 0), fmt) }), 'success');
    setOpen(false);
    await load();
    reset(); // the dashboard reloads (the audit log shows the change)
  };
  const submit = () => {
    const v = toMb(text);
    if (v === null) { setError(t(`${Q}.range`)); return; }
    setError(undefined);
    void set(v);
  };
  return (
    <Card title={t(`${Q}.title`)} headingLevel={2} data-testid="student-storage" data-used={info?.used_bytes ?? ''} data-quota={info?.quota_bytes ?? ''} data-custom={info?.custom_mb ?? ''}>
      {failed ? <p className="ad-small ad-muted">{t(`${Q}.loadError`)}</p> : !info ? <p className="ad-small ad-muted">{t(`${Q}.loading`)}</p> : (
        <div className="ad-stack">
          <dl className="ad-dl">
            <dt>{t(`${Q}.used`)}</dt><dd dir="ltr">{bytes(Number(info.used_bytes))}</dd>
            <dt>{t(`${Q}.limit`)}</dt><dd><span dir="ltr">{bytes(Number(info.quota_bytes))}</span> · {info.custom_mb ? t(`${Q}.custom`) : t(`${Q}.general`)}</dd>
            {info.custom_mb && info.reason ? <><dt>{t(`${Q}.reason`)}</dt><dd>{info.reason}</dd></> : null}
          </dl>
          {Number(info.used_bytes) > Number(info.quota_bytes) && <p className="ad-small" role="status">{t(`${Q}.over`)}</p>}
          <p className="ad-small ad-muted">{t(`${Q}.numbersOnly`)}</p>
          {owner && (
            <div className="ad-actions">
              <Button onClick={() => { setText(String(gb(info.custom_mb ?? info.default_mb))); setReason(info.reason ?? ''); setError(undefined); setOpen(true); }} data-testid="student-quota-edit">{t(`${Q}.edit`)}</Button>
              {info.custom_mb && <Button variant="ghost" loading={busy} onClick={() => { void set(null); }} data-testid="student-quota-reset">{t(`${Q}.reset`, { gb: formatNumber(gb(info.default_mb), fmt) })}</Button>}
            </div>
          )}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${Q}.editTitle`)}
        footer={<>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('admin.common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={submit} data-testid="student-quota-save">{t(`${Q}.save`)}</Button>
        </>}>
        <div className="ad-stack">
          <TextField name="student-quota-gb" inputMode="decimal" dir="ltr" label={t(`${Q}.studentLabel`)} hint={t(`${Q}.studentHint`)} value={text} error={error}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} />
          <TextField name="student-quota-reason" label={t(`${Q}.reasonLabel`)} value={reason} maxLength={300}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setReason(e.currentTarget.value)} />
        </div>
      </Modal>
    </Card>
  );
}
