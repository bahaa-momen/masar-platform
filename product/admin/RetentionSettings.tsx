import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { formatNumber } from '../../src/lib/format';
import { Button, Card, Checkbox, TextField, useToast } from '../../src/components/ui';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * W-7 — unused accounts, for the owner (settings.manage): the switch, the months (12–36) and the numbers
 * (notices waiting, e-mails that failed, requests waiting for approval). The requests themselves appear in
 * the list below this card and are approved with the usual button (Q-91: nothing is deleted by itself).
 * Texts: product.admin.retention.*
 */
const R = 'product.admin.retention';
interface State { on: boolean; months: number; notices: number; emails_failed: number; waiting: number }

export function RetentionSettings() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [s, setS] = useState<State | null>(null);
  const [on, setOn] = useState(true);
  const [months, setMonths] = useState('12');
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await client.rpc('admin_retention');
    if (error || !data) { setS(null); return; }
    const v = data as State;
    setS(v); setOn(Boolean(v.on)); setMonths(String(v.months ?? 12));
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  const save = async () => {
    const m = Number(months.trim());
    if (!Number.isInteger(m) || m < 12 || m > 36) { setErr(t(`${R}.range`)); return; }
    setErr(undefined); setBusy(true);
    const { error } = await client.rpc('admin_retention_set', { p_on: on, p_months: m });
    setBusy(false);
    if (error) { toast.show(t(`${R}.failed`), 'error'); return; }
    toast.show(t(`${R}.saved`), 'success');
    await load();
  };
  return (
    <Card title={t(`${R}.title`)} headingLevel={2} data-testid="retention-settings">
      <p className="ad-small">{t(`${R}.desc`)}</p>
      <Checkbox name="retention-on" label={t(`${R}.on`)} checked={on} onChange={(e: ChangeEvent<HTMLInputElement>) => setOn(e.currentTarget.checked)} data-testid="retention-on" />
      <TextField name="retention-months" label={t(`${R}.months`)} inputMode="numeric" value={months} error={err}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setMonths(e.currentTarget.value)} data-testid="retention-months" />
      <p className="ad-small ad-muted" data-testid="retention-numbers">
        {t(`${R}.numbers`, { notices: formatNumber(s.notices, fmt), failed: formatNumber(s.emails_failed, fmt), waiting: formatNumber(s.waiting, fmt) })}
      </p>
      <p className="ad-small ad-muted">{t(`${R}.mailHow`)}</p>
      <Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="retention-save">{t(`${R}.save`)}</Button>
    </Card>
  );
}
