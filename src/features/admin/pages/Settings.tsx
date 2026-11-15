import type { ChangeEvent } from 'react';
import type { Change } from '../ui';
import { useState } from 'react';
import { Button, Card, Checkbox, TextField } from '../../../components/ui';
import { useApp } from '../../../i18n/I18nProvider';
import { formatNumber } from '../../../lib/format';
import { useAdmin, type DispatchResult } from '../store';
import { AdminPage, SimTag, fieldError, useAdminText, useRun } from '../ui';
import { useAdminMode } from '../mode';

const DAY_CHOICES = [14, 7, 5, 3, 2, 1];

/** Platform settings (owner only). The 72 h read-only period is fixed by D-04 and is not a setting (D-04c). */
export function SettingsPage() {
  const { StorageQuotaSetting, AiSettings } = useAdminMode();
  const { t, fmt } = useAdminText();
  const { update, brandName } = useApp();
  const { state } = useAdmin();
  const run = useRun();
  const [name, setName] = useState(state.settings.platformName ?? '');
  const [days, setDays] = useState<number[]>(state.settings.reminderDays);
  const [res, setRes] = useState<DispatchResult | null>(null);
  const save = () => {
    const r = run({ type: 'settings.update', platformName: name.trim() || null, reminderDays: days }, 'admin.settings.saved');
    setRes(r);
    // Live effect across the whole preview (same mechanism as the 1A display settings).
    if (r.ok) update({ brandNameOverride: name.trim() || null });
  };
  return (
    <AdminPage title={t('admin.nav.settings')} description={t('admin.settings.desc')} badge={<SimTag />}>
      <Card title={t('admin.settings.general')} headingLevel={2}>
        <div className="ad-stack">
          <TextField label={t('admin.settings.name')} hint={t('admin.settings.nameHint', { name: brandName })} value={name} name="platformName" maxLength={60}
            onChange={(e: Change) => setName(e.currentTarget.value)} error={fieldError(res, 'platformName', t)} />
          <fieldset className="ad-fieldset">
            <legend>{t('admin.settings.reminders')}</legend>
            <div className="ad-chips">
              {DAY_CHOICES.map((d) => (
                <Checkbox key={d} label={t('admin.settings.daysBefore', { n: formatNumber(d, fmt) })} checked={days.includes(d)} name={`rem-${d}`}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => { const on = e.currentTarget.checked; setDays((l) => (on ? [...l, d] : l.filter((x) => x !== d)).sort((a, b) => b - a)); }} />
              ))}
            </div>
            {fieldError(res, 'reminderDays', t) && <p className="ui-field__error" role="alert">{fieldError(res, 'reminderDays', t)}</p>}
            <p className="ad-small ad-muted">{t('admin.settings.remindersHint')}</p>
          </fieldset>
          <div className="ad-actions"><Button variant="primary" onClick={save} data-testid="save-settings">{t('admin.common.save')}</Button></div>
        </div>
      </Card>
      <Card title={t('admin.settings.fixed')} headingLevel={2}>
        <dl className="ad-dl">
          <dt>{t('admin.settings.readOnly')}</dt><dd data-testid="readonly-fixed">{t('admin.settings.readOnlyValue', { n: formatNumber(72, fmt) })}</dd>
          <dt>{t('admin.settings.quota')}</dt><dd>{StorageQuotaSetting ? <StorageQuotaSetting /> : t('admin.settings.quotaPending')}</dd>
          <dt>{t('admin.settings.twofa')}</dt><dd>{t('admin.settings.twofaPending')}</dd>
          <dt>{t('admin.settings.prices')}</dt><dd>{t('admin.settings.pricesPending')}</dd>
        </dl>
      </Card>
      {AiSettings && <AiSettings />}
    </AdminPage>
  );
}
