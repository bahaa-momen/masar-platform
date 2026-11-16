import { useEffect, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Segmented, Switch, TextField, useToast } from '../../../src/components/ui';
import { EmptyState, ErrorState, Skeleton } from '../../../src/components/states';
import { formatNumber } from '../../../src/lib/format';
import { PageHeader } from '../../../src/features/app/common';
import { RoutedTabs } from '../../../src/features/app/RoutedTabs';
import { appHref } from '../../../src/features/app/nav';
import { useNotify } from './NotifyProvider';
import { ALWAYS, CATEGORIES, draftOfSettings, settingsErrors, settingsOf, shown, unreadOf, type SettingsDraft } from './model';
import { N, NoticeItem, ReminderDialog, ReminderList } from './parts';
import { askTest, pushState, turnPushOff, turnPushOn, type PushState } from '../../pwa/push';

const TABS = ['all', 'reminders', 'settings'] as const;
type Tab = (typeof TABS)[number];

/**
 * Phase 8A — the notification centre (§28): #app/notifications (the list), #app/notifications/reminders
 * (her own reminders, and free study reminders) and #app/notifications/settings (categories, timing,
 * the browser alert, the channels of Phase 11).
 */
export function ProductNotifications({ rest }: { rest: string[] }) {
  const { t } = useApp();
  const { status, refresh } = useNotify();
  const tab: Tab = (TABS as readonly string[]).includes(rest[0] ?? '') ? (rest[0] as Tab) : 'all';
  return (
    <div className="st-page" data-page="notifications" data-testid="notify-page">
      <PageHeader title={t('student.nav.notifications')} description={t(`${N}.desc`)} />
      {status === 'loading' ? <div aria-busy="true"><Skeleton lines={5} label={t(`${N}.loading`)} /></div>
        : status === 'error' ? <ErrorState title={t(`${N}.loadErrorTitle`)} description={t(`${N}.loadError`)}
          action={<Button onClick={() => { void refresh(); }}>{t(`${N}.retry`)}</Button>} />
          : (
            <RoutedTabs label={t(`${N}.tabs.label`)} selected={tab} hrefFor={(id) => (id === 'all' ? appHref('notifications') : appHref('notifications', id))}
              items={[
                { id: 'all', label: t(`${N}.tabs.all`), content: <AllTab /> },
                { id: 'reminders', label: t(`${N}.tabs.reminders`), content: <RemindersTab /> },
                { id: 'settings', label: t(`${N}.tabs.settings`), content: <SettingsTab /> },
              ]} />
          )}
    </div>
  );
}

type Show = 'all' | 'unread' | 'hidden';

function AllTab() {
  const { t, fmt } = useApp();
  const { notices, mark, writeReason } = useNotify();
  const [show, setShow] = useState<Show>('all');
  const unread = unreadOf(notices);
  const hidden = notices.filter((n) => n.hidden);
  const list = show === 'unread' ? unread : show === 'hidden' ? hidden : shown(notices);
  const n = (v: number) => formatNumber(v, fmt);
  return (
    <div className="st-stack" data-testid="notify-all" data-unread={unread.length} data-count={shown(notices).length}>
      {writeReason && <p className="pc-banner" role="note">{writeReason}</p>}
      <div className="nt-toolbar">
        <Segmented legend={t(`${N}.show.legend`)} name="notify-show" value={show} onChange={(v) => setShow(v as Show)}
          options={[
            { value: 'all', label: t(`${N}.show.all`) },
            { value: 'unread', label: `${t(`${N}.show.unread`)} (${n(unread.length)})` },
            { value: 'hidden', label: `${t(`${N}.show.hidden`)} (${n(hidden.length)})` },
          ]} />
        <Button size="sm" icon="check" disabledReason={writeReason ?? (unread.length ? undefined : t(`${N}.allReadAlready`))}
          onClick={() => { void mark(unread.map((x) => x.key), 'read'); }} data-testid="notify-read-all">{t(`${N}.readAll`)}</Button>
      </div>
      {list.length
        ? <ul className="nt-list" data-testid="notify-list">{list.map((x) => <NoticeItem key={x.key} n={x} />)}</ul>
        : <div data-testid="notify-empty"><EmptyState icon="bell" title={t(`${N}.empty.${show}.title`)} description={t(`${N}.empty.${show}.desc`)} /></div>}
      <p className="st-small st-muted">{t(`${N}.howItWorks`)}</p>
    </div>
  );
}

function RemindersTab() {
  const { t } = useApp();
  const { sources, writeReason } = useNotify();
  const [adding, setAdding] = useState(false);
  const list = sources?.reminders ?? [];
  return (
    <div className="st-stack" data-testid="notify-reminders">
      <Card title={t(`${N}.reminder.mine`)} headingLevel={2}
        actions={<Button size="sm" variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="reminder-add-free">{t(`${N}.reminder.addFree`)}</Button>}>
        <div className="st-stack">
          <p className="st-small st-muted">{t(`${N}.reminder.mineHint`)}</p>
          <ReminderList list={list} showItem testId="reminders-all" />
        </div>
      </Card>
      <ReminderDialog open={adding} onClose={() => setAdding(false)} target={null} />
    </div>
  );
}

type Permission = 'unsupported' | 'default' | 'granted' | 'denied';
const permissionNow = (): Permission => (typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission as Permission : 'unsupported');

function SettingsTab() {
  const { t } = useApp();
  const { sources, saveSettings, writeReason } = useNotify();
  const [d, setD] = useState<SettingsDraft | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState<Permission>(permissionNow);
  const current = sources?.settings;
  useLayoutEffect(() => { if (current) setD(draftOfSettings(current)); }, [current]);
  if (!d) return null;
  const errors = settingsErrors(d);
  const v = (k?: string) => (tried && k ? t(`${N}.settings.v.${k}`) : undefined);
  const toggleCat = (c: (typeof CATEGORIES)[number], on: boolean) => setD({ ...d, disabled: on ? d.disabled.filter((x) => x !== c) : [...d.disabled, c] });
  const setBrowser = async (on: boolean) => {
    if (on && perm === 'default') {
      try { setPerm(await window.Notification.requestPermission() as Permission); } catch { setPerm(permissionNow()); }
    }
    setD({ ...d, browser: on });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || writeReason || Object.keys(errors).length) return;
    setBusy(true);
    await saveSettings(settingsOf(d));
    setBusy(false);
  };
  return (
    <form noValidate onSubmit={submit} className="st-stack" data-testid="notify-settings">
      <Card title={t(`${N}.settings.categories`)} headingLevel={2}>
        <div className="st-stack">
          <div className="nt-cats">
            {CATEGORIES.map((c) => (
              <Checkbox key={c} name={`notify-cat-${c}`} label={t(`${N}.categories.${c}`)} checked={!d.disabled.includes(c)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => toggleCat(c, ev.target.checked)} data-testid={`notify-cat-${c}`} />
            ))}
          </div>
          <p className="st-small st-muted">{t(`${N}.settings.always`, { list: ALWAYS.map((c) => t(`${N}.categories.${c}`)).join(t(`${N}.settings.listSep`)) })}</p>
        </div>
      </Card>
      <Card title={t(`${N}.settings.timing`)} headingLevel={2}>
        <div className="nt-row">
          <TextField name="notify-lecture-minutes" inputMode="numeric" dir="ltr" label={t(`${N}.settings.lectureMinutes`)} hint={t(`${N}.settings.lectureHint`)}
            value={d.lectureMinutes} error={v(errors.lectureMinutes)} onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, lectureMinutes: ev.target.value })} />
          <TextField name="notify-task-hours" inputMode="numeric" dir="ltr" label={t(`${N}.settings.taskHours`)} hint={t(`${N}.settings.taskHint`)}
            value={d.taskHours} error={v(errors.taskHours)} onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, taskHours: ev.target.value })} />
          <TextField name="notify-exam-days" dir="ltr" label={t(`${N}.settings.examDays`)} hint={t(`${N}.settings.examHint`)}
            value={d.examDays} error={v(errors.examDays)} onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, examDays: ev.target.value })} />
        </div>
      </Card>
      <Card title={t(`${N}.settings.browserTitle`)} headingLevel={2}>
        <div className="st-stack" data-testid="notify-browser-card" data-permission={perm}>
          <div data-testid="notify-browser"><Switch label={t(`${N}.settings.browser`)} checked={d.browser} onChange={(on) => { void setBrowser(on); }} /></div>
          <p className="st-small st-muted">{t(`${N}.settings.browserHint`)}</p>
          <p className="st-small" role="status" data-testid="notify-browser-state">{t(`${N}.settings.permission.${perm}`)}</p>
        </div>
      </Card>
      <PushCard />
      <Card title={t(`${N}.settings.quietTitle`)} headingLevel={2}>
        <div className="st-stack" data-testid="notify-quiet">
          <Switch label={t(`${N}.settings.quietOn`)} checked={d.quietOn} onChange={(on) => setD({ ...d, quietOn: on })} />
          {d.quietOn && (
            <div className="nt-row">
              <TextField name="notify-quiet-from" type="time" dir="ltr" label={t(`${N}.settings.quietFrom`)} value={d.quietFrom} error={v(errors.quietFrom)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, quietFrom: ev.target.value })} />
              <TextField name="notify-quiet-to" type="time" dir="ltr" label={t(`${N}.settings.quietTo`)} value={d.quietTo} error={v(errors.quietTo)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, quietTo: ev.target.value })} />
            </div>
          )}
          <p className="st-small st-muted">{t(`${N}.settings.quietHint`)}</p>
        </div>
      </Card>
      <Card title={t(`${N}.settings.channels`)} headingLevel={2}>
        <ul className="nt-channels" data-testid="notify-channels">
          <li><span>{t(`${N}.settings.inApp`)}</span><Badge tone="success">{t(`${N}.settings.working`)}</Badge></li>
          <li><span>{t(`${N}.settings.email`)}</span><Badge tone="neutral">{t(`${N}.settings.later`)}</Badge></li>
          <li><span>{t(`${N}.settings.push`)}</span><Badge tone="neutral">{t(`${N}.settings.pushAbove`)}</Badge></li>
        </ul>
        <p className="st-small st-muted">{t(`${N}.settings.channelsHint`)}</p>
      </Card>
      <div><Button type="submit" variant="primary" loading={busy} disabledReason={writeReason} data-testid="notify-save">{t(`${N}.settings.save`)}</Button></div>
    </form>
  );
}

/**
 * Phase 11E — notifications on this phone or computer, even with the site closed (Q-98 a). Says plainly
 * when they cannot work here (the browser, an iPhone that has not installed the app, blocked in the
 * browser, or the server part not switched on yet), and offers a test.
 */
function PushCard() {
  const { t } = useApp();
  const toast = useToast();
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  useEffect(() => { let on = true; pushState().then((x) => { if (on) setState(x); }, () => { if (on) setState('notReady'); }); return () => { on = false; }; }, []);
  const ios = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
  const run = async (f: () => Promise<PushState>) => {
    setBusy(true);
    try { setState(await f()); } catch { toast.show(t(`${N}.push.failed`), 'error'); } finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    const r = await askTest();
    setBusy(false);
    toast.show(t(`${N}.push.test.${r}`), r === 'ok' ? 'success' : 'error');
  };
  return (
    <Card title={t(`${N}.push.title`)} headingLevel={2}>
      <div className="st-stack" data-testid="push-card" data-state={state}>
        <p className="st-small st-muted">{t(`${N}.push.desc`)}</p>
        {state === 'loading' && <p className="st-small st-muted" role="status">{t(`${N}.push.loading`)}</p>}
        {state === 'unsupported' && <p className="st-small" role="status">{t(ios ? `${N}.push.iosInstall` : `${N}.push.unsupported`)}</p>}
        {state === 'notReady' && <p className="st-small" role="status">{t(`${N}.push.notReady`)}</p>}
        {state === 'denied' && <p className="st-small" role="status">{t(`${N}.push.denied`)}</p>}
        {state === 'off' && <div><Button variant="primary" icon="bell" loading={busy} onClick={() => run(turnPushOn)} data-testid="push-on">{t(`${N}.push.on`)}</Button></div>}
        {state === 'on' && (
          <>
            <p className="st-small" role="status">{t(`${N}.push.isOn`)}</p>
            <div className="nt-row">
              <Button loading={busy} onClick={test} data-testid="push-test">{t(`${N}.push.testButton`)}</Button>
              <Button variant="danger" disabled={busy} onClick={() => run(turnPushOff)} data-testid="push-off">{t(`${N}.push.off`)}</Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
