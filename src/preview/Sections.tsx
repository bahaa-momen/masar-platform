/* Gallery sections — preview code only. All text comes from i18n files. */
import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FocusEvent, ReactNode } from 'react';
import { useApp } from '../i18n/I18nProvider';
import { Icon, iconNames } from '../components/icons/Icon';
import { Logo, LogoMark } from '../components/brand/Logo';
import {
  Accordion, Avatar, Badge, Button, Card, Checkbox, IconButton, Menu, Modal, PasswordField, Progress,
  RadioGroup, Select, Stat, Switch, Table, Tabs, TextArea, TextField, useToast,
} from '../components/ui';
import { AccountStatusBanner, EmptyState, ErrorState, ForbiddenState, PlannedNotice, SimulatedNotice, Skeleton, Spinner, SuccessState } from '../components/states';
import { useForm } from '../components/form/useForm';
import { READ_ONLY_WINDOW_HOURS } from '../config/subscription';
import { rules } from '../lib/validation';
import { contrastRatio } from '../lib/contrast';
import { formatDate, formatNumber, formatPercent, formatTime, otherCalendar } from '../lib/format';

export function Section({ id, title, desc, children }: { id: string; title: string; desc?: string; children: ReactNode }) {
  return (
    <section id={id} className="pv-section" aria-labelledby={`${id}-h`}>
      <header className="pv-section__head">
        <h2 id={`${id}-h`} tabIndex={-1}>{title}</h2>
        {desc && <p className="pv-section__desc">{desc}</p>}
      </header>
      {children}
    </section>
  );
}

/* ---------- Identity ---------- */
const SWATCHES: Array<{ token: string; label: string; on: string; min: number }> = [
  { token: '--color-ink', label: 'sw_ink', on: '--color-bg', min: 4.5 },
  { token: '--color-muted', label: 'sw_muted', on: '--color-bg', min: 4.5 },
  { token: '--color-brand', label: 'sw_brand', on: '--color-surface', min: 4.5 },
  { token: '--color-gold', label: 'sw_gold', on: '--color-surface', min: 4.5 },
  { token: '--color-success', label: 'sw_success', on: '--color-surface', min: 4.5 },
  { token: '--color-warning', label: 'sw_warning', on: '--color-surface', min: 4.5 },
  { token: '--color-danger', label: 'sw_danger', on: '--color-surface', min: 4.5 },
  { token: '--color-line-strong', label: 'sw_line', on: '--color-surface', min: 3 },
  { token: '--color-surface', label: 'sw_surface', on: '--color-bg', min: 0 },
  { token: '--color-bg', label: 'sw_bg', on: '--color-ink', min: 0 },
];

export function IdentitySection() {
  const { t, resolvedTheme, settings, fmt } = useApp();
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const v: Record<string, string> = {};
    SWATCHES.forEach((s) => { v[s.token] = cs.getPropertyValue(s.token).trim(); v[s.on] = cs.getPropertyValue(s.on).trim(); });
    setValues(v);
  }, [resolvedTheme, settings.accent]);

  return (
    <Section id="identity" title={t('nav.identity')} desc={t('identity.desc')}>
      <div className="pv-grid pv-grid--2">
        <Card title={t('identity.logo')} meta={t('identity.logoDesc')}>
          <div className="pv-logo-row">
            <Logo size={44} />
            <LogoMark size={64} />
            <span className="pv-logo-dark"><LogoMark size={40} /></span>
          </div>
        </Card>
        <Card title={t('identity.colors')} meta={t('identity.colorsDesc')}>
          <ul className="pv-swatches">
            {SWATCHES.map((s) => {
              const ratio = values[s.token] ? contrastRatio(values[s.token], values[s.on]) : null;
              const pass = ratio !== null && ratio >= s.min;
              return (
                <li key={s.token} className="pv-swatch">
                  <span className="pv-swatch__chip" style={{ background: `var(${s.token})` }} aria-hidden="true" />
                  <span className="pv-swatch__text">
                    <span>{t(`identity.${s.label}`)}</span>
                    <code>{s.token}</code>
                  </span>
                  {s.min > 0 && ratio !== null && (
                    <Badge tone={pass ? 'success' : 'danger'}>
                      {t('identity.contrast', { ratio: formatNumber(ratio, fmt, 1) })} · {pass ? t('identity.pass') : t('identity.fail')}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
    </Section>
  );
}

/* ---------- Typography & layout ---------- */
export function TypographySection() {
  const { t } = useApp();
  const rows: Array<[string, ReactNode]> = [
    ['--text-3xl · display', <p className="pv-type-display">{t('typography.display')}</p>],
    ['--text-2xl · h1', <p className="pv-type-h1">{t('typography.h1')}</p>],
    ['--text-xl · h2', <p className="pv-type-h2">{t('typography.h2')}</p>],
    ['--text-lg · h3', <p className="pv-type-h3">{t('typography.h3')}</p>],
    ['--text-md · body', <p className="pv-type-body">{t('typography.body')}</p>],
    ['--text-sm · small', <p className="pv-type-small">{t('typography.small')}</p>],
    ['--text-xs · caption', <p className="pv-type-caption">{t('typography.caption')}</p>],
  ];
  return (
    <Section id="typography" title={t('nav.typography')} desc={t('typography.desc')}>
      <Card>
        <dl className="pv-type">
          {rows.map(([k, v]) => <div key={k} className="pv-type__row"><dt><code>{k}</code></dt><dd>{v}</dd></div>)}
        </dl>
      </Card>
    </Section>
  );
}

export function LayoutSection() {
  const { t } = useApp();
  return (
    <Section id="layout" title={t('nav.layout')} desc={t('layout.desc')}>
      <div className="pv-grid pv-grid--3">
        <Card title={t('layout.spacing')}>
          <ul className="pv-space">{[1, 2, 3, 4, 6, 8, 10].map((n) => <li key={n}><code>--space-{n}</code><span style={{ inlineSize: `var(--space-${n})` }} /></li>)}</ul>
        </Card>
        <Card title={t('layout.radius')}>
          <div className="pv-radius">{['sm', 'md', 'lg', 'pill'].map((r) => <span key={r} style={{ borderRadius: `var(--radius-${r})` }}><code>{r}</code></span>)}</div>
        </Card>
        <Card title={t('layout.shadow')}>
          <div className="pv-shadow">{[1, 2].map((s) => <span key={s} style={{ boxShadow: `var(--shadow-${s})` }}><code>--shadow-{s}</code></span>)}</div>
          <p className="pv-small">{t('layout.breakpoints')}</p>
        </Card>
      </div>
    </Section>
  );
}

export function IconsSection() {
  const { t } = useApp();
  return (
    <Section id="icons" title={t('nav.icons')} desc={t('icons.desc')}>
      <Card>
        <ul className="pv-icons">
          {iconNames.map((n) => <li key={n}><Icon name={n} size={22} /><code>{n}</code></li>)}
        </ul>
      </Card>
    </Section>
  );
}

/* ---------- Buttons & inputs ---------- */
export function ButtonsSection() {
  const { t } = useApp();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const press = (name: string) => () => toast.show(t('buttons.clicked', { name }), 'info');
  const save = () => { setLoading(true); window.setTimeout(() => { setLoading(false); toast.show(t('overlays.msgSuccess'), 'success'); }, 1500); };
  return (
    <Section id="buttons" title={t('nav.buttons')} desc={t('buttons.desc')}>
      <Card title={t('buttons.variants')}>
        <div className="pv-row">
          <Button variant="primary" onClick={press(t('buttons.primary'))}>{t('buttons.primary')}</Button>
          <Button onClick={press(t('buttons.secondary'))}>{t('buttons.secondary')}</Button>
          <Button variant="ghost" onClick={press(t('buttons.ghost'))}>{t('buttons.ghost')}</Button>
          <Button variant="danger" icon="trash" onClick={press(t('buttons.danger'))}>{t('buttons.danger')}</Button>
          <Button variant="gold" icon="play" onClick={press(t('buttons.gold'))}>{t('buttons.gold')}</Button>
        </div>
      </Card>
      <Card title={t('buttons.states')}>
        <div className="pv-row">
          <Button variant="primary" icon="plus" onClick={press(t('buttons.withIcon'))}>{t('buttons.withIcon')}</Button>
          <Button iconEnd="arrowNext" onClick={press(t('buttons.next'))}>{t('buttons.next')}</Button>
          <Button variant="primary" loading={loading} onClick={save}>{t('buttons.loading')}</Button>
          <Button icon="upload" disabledReason={t('buttons.disabledReason')}>{t('buttons.disabled')}</Button>
          <Button size="sm" onClick={press(t('buttons.small'))}>{t('buttons.small')}</Button>
          <IconButton icon="bell" label={t('buttons.iconLabel')} badge onClick={press(t('buttons.iconLabel'))} />
        </div>
      </Card>
    </Section>
  );
}

export function InputsSection() {
  const { t } = useApp();
  const [course, setCourse] = useState('');
  const [remind, setRemind] = useState(true);
  const [notify, setNotify] = useState(false);
  const [priority, setPriority] = useState('medium');
  const [name, setName] = useState('');
  return (
    <Section id="inputs" title={t('nav.inputs')} desc={t('inputs.desc')}>
      <Card>
        <div className="pv-grid pv-grid--2 pv-form-grid">
          <TextField label={t('inputs.name')} hint={t('inputs.nameHint')} required name="demo-name" value={name} onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)} autoComplete="name" />
          <TextField label={t('inputs.email')} type="email" dir="ltr" placeholder="name@example.com" name="demo-email" autoComplete="email" />
          <PasswordField label={t('inputs.password')} name="demo-password" />
          <Select label={t('inputs.course')} placeholder={t('inputs.coursePlaceholder')} value={course} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} options={[1, 2, 3].map((n) => ({ value: `c${n}`, label: t(`inputs.course${n}`) }))} />
          <TextArea label={t('inputs.notes')} hint={t('inputs.notesHint')} name="demo-notes" />
          <div className="pv-stack">
            <TextField label={t('inputs.errorExample')} error={t('validation.required')} required name="demo-error" defaultValue="" />
            <TextField label={t('inputs.studentId')} disabledReason={t('inputs.studentIdReason')} name="demo-sid" defaultValue="" />
          </div>
          <div className="pv-stack">
            <Checkbox label={t('inputs.remind')} checked={remind} onChange={(e: ChangeEvent<HTMLInputElement>) => setRemind(e.target.checked)} />
            <Switch label={t('inputs.switchLabel')} checked={notify} onChange={setNotify} />
          </div>
          <RadioGroup legend={t('inputs.priority')} name="demo-priority" value={priority} onChange={setPriority} options={['low', 'medium', 'high'].map((v) => ({ value: v, label: t(`inputs.${v}`) }))} />
        </div>
      </Card>
    </Section>
  );
}

/* ---------- Display & navigation ---------- */
interface GradeRow { id: string; name: string; weight: number; score: string; graded: boolean }

export function DisplaySection() {
  const { t, fmt } = useApp();
  const toast = useToast();
  const rows: GradeRow[] = [
    { id: 'r1', name: t('display.r1'), weight: 15, score: '12 / 15', graded: true },
    { id: 'r2', name: t('display.r2'), weight: 30, score: '—', graded: false },
    { id: 'r3', name: t('display.r3'), weight: 40, score: '—', graded: false },
  ];
  return (
    <Section id="display" title={t('nav.display')} desc={t('display.desc')}>
      <div className="pv-grid pv-grid--3">
        <Card title={t('display.cardTitle')} meta={t('display.cardMeta')} accentColor="brand" actions={<Button size="sm" variant="primary" onClick={() => toast.show(t('buttons.clicked', { name: t('display.open') }))}>{t('display.open')}</Button>}>
          <p className="pv-small">{t('display.cardBody')}</p>
          <Progress label={t('display.progress')} value={78} valueText={formatPercent(0.78, fmt)} />
          <div className="pv-row"><Badge tone="gold">{t('display.b_demo')}</Badge></div>
        </Card>
        <Card title={t('display.badges')}>
          <div className="pv-row">
            <Badge tone="success">{t('display.b_done')}</Badge>
            <Badge tone="warning">{t('display.b_progress')}</Badge>
            <Badge tone="danger">{t('display.b_overdue')}</Badge>
            <Badge tone="brand">{t('display.b_urgent')}</Badge>
            <Badge tone="gold"><Icon name="star" size={13} /> {t('display.b_achieve')}</Badge>
            <Badge>{t('display.b_demo')}</Badge>
          </div>
          <h4 className="pv-subhead">{t('display.avatars')}</h4>
          <div className="pv-row">{['person1', 'person2', 'person3'].map((p) => <Avatar key={p} name={t(`display.${p}`)} />)}</div>
        </Card>
        <Card>
          <div className="pv-stats">
            <Stat label={t('display.stat1')} value={formatNumber(12.5, fmt, 1)} explanation={t('display.stat1x')} />
            <Stat label={t('display.stat2')} value={formatPercent(0.64, fmt)} explanation={t('display.stat2x')} />
            <Stat label={t('display.stat3')} value={formatNumber(1, fmt)} explanation={t('display.stat3x')} />
          </div>
        </Card>
      </div>
      <Table<GradeRow>
        caption={t('display.tableCaption')}
        rowKey={(r) => r.id}
        rows={rows}
        columns={[
          { key: 'n', header: t('display.colComponent'), render: (r) => r.name },
          { key: 'w', header: t('display.colWeight'), numeric: true, render: (r) => formatPercent(r.weight / 100, fmt) },
          { key: 's', header: t('display.colScore'), numeric: true, render: (r) => <bdi>{r.score}</bdi> },
          { key: 'st', header: t('display.colStatus'), render: (r) => <Badge tone={r.graded ? 'success' : 'neutral'}>{r.graded ? t('display.graded') : t('display.pending')}</Badge> },
        ]}
      />
    </Section>
  );
}

export function NavigationSection() {
  const { t } = useApp();
  const toast = useToast();
  const choose = (k: string) => () => toast.show(t('navigation.chose', { item: t(`navigation.${k}`) }));
  return (
    <Section id="navigation" title={t('nav.navigation')} desc={t('navigation.desc')}>
      <div className="pv-grid pv-grid--2">
        <Card>
          <Tabs label={t('navigation.tabsLabel')} items={[1, 2, 3].map((n) => ({ id: `t${n}`, label: t(`navigation.t${n}`), content: <p className="pv-small">{t(`navigation.p${n}`)}</p> }))} />
          <Menu label={t('navigation.menu')} items={[
            { id: 'e', label: t('navigation.m_edit'), icon: 'edit', onSelect: choose('m_edit') },
            { id: 'a', label: t('navigation.m_archive'), icon: 'archive', onSelect: choose('m_archive') },
            { id: 'd', label: t('navigation.m_delete'), icon: 'trash', danger: true, onSelect: choose('m_delete') },
          ]} />
        </Card>
        <Card title={t('navigation.faq')}>
          <Accordion headingLevel={4} items={[1, 2, 3].map((n) => ({ id: `q${n}`, title: t(`navigation.q${n}`), content: <p>{t(`navigation.a${n}`)}</p> }))} />
        </Card>
      </div>
    </Section>
  );
}

export function OverlaysSection() {
  const { t } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <Section id="overlays" title={t('nav.overlays')} desc={t('overlays.desc')}>
      <Card>
        <div className="pv-row">
          <Button variant="primary" icon="archive" onClick={() => setOpen(true)}>{t('overlays.openModal')}</Button>
          <Button onClick={() => toast.show(t('overlays.msgSuccess'), 'success')}>{t('overlays.toastSuccess')}</Button>
          <Button onClick={() => toast.show(t('overlays.msgError'), 'error')}>{t('overlays.toastError')}</Button>
          <Button onClick={() => toast.show(t('overlays.msgInfo'), 'info')}>{t('overlays.toastInfo')}</Button>
        </div>
      </Card>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('overlays.modalTitle')}
        footer={<>
          <Button onClick={() => setOpen(false)}>{t('overlays.cancel')}</Button>
          <Button variant="primary" onClick={() => { setOpen(false); toast.show(t('overlays.archived'), 'success'); }}>{t('overlays.confirm')}</Button>
        </>}
      >
        <p>{t('overlays.modalBody')}</p>
      </Modal>
    </Section>
  );
}

/* ---------- States ---------- */
export function StatesSection() {
  const { t, fmt } = useApp();
  const toast = useToast();
  return (
    <Section id="states" title={t('nav.states')} desc={t('states.desc')}>
      <div className="pv-grid pv-grid--2">
        <Card><Spinner label={t('states.loading')} /><Skeleton label={t('states.skeleton')} /></Card>
        <EmptyState icon="tasks" title={t('states.emptyTitle')} description={t('states.emptyDesc')} action={<Button variant="primary" icon="plus" onClick={() => toast.show(t('buttons.clicked', { name: t('states.emptyAction') }))}>{t('states.emptyAction')}</Button>} />
        <ErrorState title={t('states.errorTitle')} description={t('states.errorDesc')} action={<Button icon="arrowBack" onClick={() => toast.show(t('states.retried'))}>{t('states.retry')}</Button>} />
        <SuccessState title={t('states.successTitle')} description={t('states.successDesc')} />
        <ForbiddenState title={t('states.forbiddenTitle')} description={t('states.forbiddenDesc')} />
        <div className="pv-stack">
          <PlannedNotice title={t('states.plannedTitle', { phase: formatNumber(6, fmt) })} description={t('states.plannedDesc')} />
          <SimulatedNotice title={t('states.simulatedTitle')} description={t('states.simulatedDesc')} />
        </div>
      </div>
      <AccountStatusBanner kind="expiring" title={t('states.expiringTitle')} description={t('states.expiringDesc', { date: formatDate(new Date(Date.now() + 5 * 864e5), fmt), hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })} actions={<Button size="sm" icon="chat" onClick={() => toast.show(t('buttons.clicked', { name: t('states.renew') }))}>{t('states.renew')}</Button>} />
      <AccountStatusBanner kind="readonly" title={t('states.readonlyTitle')} description={t('states.readonlyDesc', { hours: formatNumber(READ_ONLY_WINDOW_HOURS, fmt) })} actions={<>
        <Button size="sm" icon="download" disabledReason={t('states.exportPlanned')}>{t('states.export')}</Button>
        <Button size="sm" variant="primary" icon="chat" onClick={() => toast.show(t('buttons.clicked', { name: t('states.renew') }))}>{t('states.renew')}</Button>
      </>} />
      <AccountStatusBanner kind="locked" title={t('states.lockedTitle')} description={t('states.lockedDesc')} actions={<Button size="sm" variant="primary" icon="chat" onClick={() => toast.show(t('buttons.clicked', { name: t('states.renew') }))}>{t('states.renew')}</Button>} />
    </Section>
  );
}

/* ---------- Forms ---------- */
export function FormsSection() {
  const { t, fmt } = useApp();
  const toast = useToast();
  const [fail, setFail] = useState(false);
  const [result, setResult] = useState<'none' | 'ok' | 'error'>('none');
  const schema = useMemo(() => ({
    name: [rules.required(), rules.minLength(3), rules.maxLength(80)],
    email: [rules.required(), rules.email()],
    password: [rules.required(), rules.minLength(8), rules.password()],
    confirm: [rules.required(), rules.matches('password')],
    terms: [rules.checked()],
  }), []);
  const initial = useMemo(() => ({ name: '', email: '', password: '', confirm: '', terms: 'false' }), []);
  const f = useForm(schema, initial);
  const err = (k: string) => (f.errors[k] ? t(f.errors[k].key, f.errors[k].vars) : undefined);
  const errorCount = Object.keys(f.errors).length;
  const bind = (k: string) => ({
    name: k,
    value: f.values[k],
    onChange: (e: ChangeEvent<HTMLInputElement>) => f.setValue(k, e.target.value),
    onBlur: (_e: FocusEvent<HTMLInputElement>) => f.blur(k),
    error: err(k),
    required: true,
  });

  const onSubmit = f.handleSubmit(async () => {
    setResult('none');
    await new Promise((r) => window.setTimeout(r, 1200));
    if (fail) { setResult('error'); toast.show(t('forms.networkError'), 'error'); return; }
    setResult('ok');
    toast.show(t('forms.success'), 'success');
  });

  return (
    <Section id="forms" title={t('nav.forms')} desc={t('forms.desc')}>
      <Card title={t('forms.title')} accentColor="gold">
        <SimulatedNotice title={t('states.simulatedTitle')} description={t('forms.desc')} />
        <form className="pv-form" noValidate onSubmit={onSubmit}>
          {errorCount > 0 && f.submitCount >= 0 && Object.values(f.touched).some(Boolean) && (
            <p className="pv-form__summary" role="alert">{t('forms.summary', { n: formatNumber(errorCount, fmt) })}</p>
          )}
          <div className="pv-grid pv-grid--2 pv-form-grid">
            <TextField label={t('forms.name')} autoComplete="name" {...bind('name')} />
            <TextField label={t('forms.email')} type="email" dir="ltr" autoComplete="email" {...bind('email')} />
            <PasswordField label={t('forms.password')} hint={t('forms.passwordRules')} autoComplete="new-password" {...bind('password')} />
            <PasswordField label={t('forms.confirm')} autoComplete="new-password" {...bind('confirm')} />
          </div>
          <Checkbox name="terms" label={t('forms.terms')} checked={f.values.terms === 'true'} onChange={(e: ChangeEvent<HTMLInputElement>) => f.setValue('terms', String(e.target.checked))} onBlur={() => f.blur('terms')} error={err('terms')} />
          <Checkbox label={t('forms.simulateFailure')} checked={fail} onChange={(e: ChangeEvent<HTMLInputElement>) => setFail(e.target.checked)} />
          {result === 'ok' && <SuccessState title={t('states.successTitle')} description={t('forms.success')} />}
          {result === 'error' && <ErrorState title={t('states.errorTitle')} description={t('forms.networkError')} />}
          <div className="pv-row">
            <Button type="submit" variant="primary" loading={f.submitting} data-testid="signup-submit">{t('forms.submit')}</Button>
            <Button onClick={() => { f.reset(); setResult('none'); }}>{t('forms.reset')}</Button>
            <span className="pv-small" data-testid="submit-count">{t('forms.attempts', { n: formatNumber(f.submitCount, fmt) })}</span>
          </div>
        </form>
      </Card>
    </Section>
  );
}

/* ---------- Dates ---------- */
export function DatesSection() {
  const { t, fmt, settings } = useApp();
  const now = new Date();
  const exam = new Date(now.getTime() + 12 * 864e5);
  exam.setHours(10, 0, 0, 0);
  const second = { ...fmt, calendar: otherCalendar(fmt.calendar) };
  const rows: Array<[string, ReactNode]> = [
    [t('dates.today'), <span>{formatDate(now, fmt)}{settings.showSecondaryCalendar && <span className="pv-secondary"> · {formatDate(now, second)}</span>}</span>],
    [t('dates.exam'), <span>{formatDate(exam, fmt)}{settings.showSecondaryCalendar && <span className="pv-secondary"> · {formatDate(exam, second)}</span>}</span>],
    [t('dates.time'), formatTime(exam, fmt)],
    [t('dates.number'), t('dates.hours', { n: formatNumber(1250, fmt) })],
    [t('dates.decimal'), formatNumber(3.45, fmt, 2)],
    [t('dates.percent'), formatPercent(0.875, fmt)],
    [t('dates.timezone'), <code>{settings.timeZone}</code>],
    [t('dates.weekStart'), ''],
  ];
  return (
    <Section id="dates" title={t('nav.dates')} desc={t('dates.desc')}>
      <Card>
        <dl className="pv-dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </Card>
    </Section>
  );
}

export function AboutSection() {
  const { t } = useApp();
  const list = (prefix: string, n: number) => <ul className="pv-list">{Array.from({ length: n }, (_, i) => <li key={i}>{t(`about.${prefix}${i + 1}`)}</li>)}</ul>;
  return (
    <Section id="about" title={t('nav.about')}>
      <div className="pv-grid pv-grid--3">
        <Card title={t('about.real')} accentColor="brand">{list('real', 5)}</Card>
        <Card title={t('about.sim')} accentColor="gold">{list('sim', 2)}</Card>
        <Card title={t('about.not')}>{list('not', 4)}</Card>
      </div>
    </Section>
  );
}
