import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Badge, Button, Card, Segmented } from '../../../components/ui';
import { PlannedNotice, SimulatedNotice } from '../../../components/states';
import { TextField } from '../../../components/ui';
import { DisplaySettings } from '../../../components/settings/DisplaySettings';
import { Icon } from '../../../components/icons/Icon';
import { useAuth } from '../../../services/auth';
import { formatDate, formatDuration, formatNumber, formatTime } from '../../../lib/format';
import { useNow } from '../../../lib/useNow';
import { PageHeader, useAccess, useWriteReason } from '../common';
import { useStudentPrefs, type WeekStart } from '../state';
import { DashboardCustomizer } from './Home';
import { TIME_ZONES } from '../shell/StudentSimPanel';

/** "My space" (D-23): personal display choices for this session only, applied instantly. */
export function SpacePage() {
  const { t, settings, update } = useApp();
  const { prefs, setPrefs } = useStudentPrefs();
  const [draft, setDraft] = useState(prefs.motivation ?? '');
  const tooLong = draft.trim().length > 140;
  return (
    <div className="st-page" data-page="space">
      <PageHeader title={t('student.nav.space')} description={t('student.space.desc')} />
      <SimulatedNotice title={t('student.space.sessionTitle')} description={t('student.space.sessionDesc')} />
      <div className="st-grid">
        <Card title={t('student.space.display')} headingLevel={2}>
          <DisplaySettings namePrefix="space-" />
        </Card>
        <Card title={t('student.space.timeTitle')} headingLevel={2}>
          <div className="st-stack">
            <Segmented legend={t('student.sim.weekStart')} name="space-week" value={String(prefs.weekStart)} onChange={(v) => setPrefs({ weekStart: Number(v) as WeekStart })}
              options={[6, 0, 1].map((d) => ({ value: String(d), label: t(`student.weekdays.long.${d}`) }))} />
            <Segmented legend={t('student.sim.timeZone')} name="space-tz" value={settings.timeZone} onChange={(v) => update({ timeZone: v })}
              options={TIME_ZONES.map((z) => ({ value: z, label: t(`student.tz.${z.split('/')[1]}`) }))} />
            <p className="st-small st-muted">{t('student.space.tzNote')}</p>
          </div>
        </Card>
        <Card title={t('student.space.messageTitle')} headingLevel={2}>
          <form className="st-stack" onSubmit={(e: ChangeEvent<HTMLFormElement>) => { e.preventDefault(); if (!tooLong) setPrefs({ motivation: draft.trim() || null }); }}>
            <TextField label={t('student.space.message')} hint={t('student.space.messageHint')} value={draft} maxLength={200}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)} error={tooLong ? t('student.form.tooLong', { n: 140 }) : undefined} />
            <div className="st-sim__row">
              <Button type="submit" variant="primary">{t('student.space.apply')}</Button>
              <Button onClick={() => { setDraft(''); setPrefs({ motivation: null }); }}>{t('student.space.useSample')}</Button>
            </div>
          </form>
        </Card>
        <Card title={t('student.custom.title')} headingLevel={2}>
          <DashboardCustomizer />
          <a className="st-link-sm" href="#app/home">{t('student.space.seeHome')}</a>
        </Card>
      </div>
    </div>
  );
}

/** Settings and privacy: what this preview does with data, and the local-files principle (D-28). */
export function SettingsPage() {
  const { t, fmt } = useApp();
  const reason = useWriteReason();
  return (
    <div className="st-page" data-page="settings">
      <PageHeader title={t('student.nav.settings')} description={t('student.settings.desc')} />
      <div className="st-grid">
        <Card title={t('student.settings.previewTitle')} headingLevel={2}>
          <ul className="st-checks">
            {['p1', 'p2', 'p3', 'p4'].map((k) => <li key={k}><Icon name="check" size={16} /> {t(`student.settings.preview.${k}`)}</li>)}
          </ul>
        </Card>
        <Card title={t('student.settings.filesTitle')} headingLevel={2}>
          <ul className="st-checks">
            {['f1', 'f2', 'f3', 'f4'].map((k) => <li key={k}><Icon name="shield" size={16} /> {t(`student.settings.files.${k}`)}</li>)}
          </ul>
        </Card>
        <Card title={t('student.settings.whoTitle')} headingLevel={2}>
          <p>{t('student.settings.who')}</p>
          <a className="st-link-sm" href="#privacy">{t('student.settings.privacyLink')}</a>
        </Card>
        <Card title={t('student.settings.dataTitle')} headingLevel={2}>
          <div className="st-stack">
            <p className="st-small st-muted">{t('student.settings.dataDesc')}</p>
            <div><a className="ui-btn ui-btn--secondary ui-btn-link" href="#account"><span className="ui-btn__label">{t('student.settings.toAccount')}</span></a></div>
            <div><Button variant="danger" icon="trash" disabledReason={reason}>{t('student.settings.deleteData')}</Button></div>
          </div>
        </Card>
        <Card title={t('student.settings.notifTitle')} headingLevel={2}>
          <PlannedNotice title={t('student.planned.title', { n: formatNumber(8, fmt) })} description={t('student.planned.notifications')} />
        </Card>
      </div>
    </div>
  );
}

/** Subscription and support: a read-only summary of the 1C session, with a link to #account (1C unchanged). */
export function SubscriptionPage() {
  const { t, fmt } = useApp();
  const { session } = useAuth();
  const access = useAccess();
  const now = useNow(30000);
  const exp = access.expiresAt;
  const days = exp ? Math.max(0, Math.ceil((exp.getTime() - now.getTime()) / 864e5)) : null;
  const tone = access.state === 'readOnly' ? 'warning' : access.expiringSoon ? 'gold' : 'success';
  const stateKey = access.state === 'readOnly' ? 'readOnly' : access.expiringSoon ? 'expiring' : 'active';
  return (
    <div className="st-page" data-page="subscription">
      <PageHeader title={t('student.nav.subscription')} description={t('student.sub.desc')} />
      <div className="st-grid">
        <Card title={t('student.sub.summary')} headingLevel={2} actions={<Badge tone={tone}>{t(`student.sub.state.${stateKey}`)}</Badge>}>
          <dl className="st-dl" data-testid="sub-summary">
            <dt>{t('student.sub.account')}</dt><dd>{session?.user.fullName}</dd>
            <dt>{t('student.sub.email')}</dt><dd><bdi dir="ltr" className="st-email">{session?.user.email}</bdi></dd>
            {exp && <><dt>{t('student.sub.expires')}</dt><dd>{formatDate(exp, fmt)} · {formatTime(exp, fmt)}</dd></>}
            {days !== null && access.state === 'full' && <><dt>{t('student.sub.daysLeft')}</dt><dd>{formatNumber(days, fmt)}</dd></>}
            {access.state === 'readOnly' && access.msLeft !== null && <><dt>{t('student.sub.readLeft')}</dt><dd>{formatDuration(access.msLeft, fmt)}</dd></>}
          </dl>
          <p className="st-small st-muted st-mt">{t('student.sub.realClock')}</p>
        </Card>
        <Card title={t('student.sub.actions')} headingLevel={2}>
          <div className="st-stack">
            <p>{t('student.sub.actionsDesc')}</p>
            <div><a className="ui-btn ui-btn--primary ui-btn-link" href="#account" data-testid="to-account"><span className="ui-btn__label">{t('student.sub.toAccount')}</span></a></div>
            <div><a className="ui-btn ui-btn--ghost ui-btn-link" href="#subscribe"><span className="ui-btn__label">{t('student.sub.plans')}</span></a></div>
          </div>
        </Card>
        <Card title={t('student.sub.support')} headingLevel={2}>
          <p>{t('student.sub.supportDesc')}</p>
        </Card>
      </div>
    </div>
  );
}
