import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Checkbox, Select, TextArea, TextField, useToast } from '../../src/components/ui';
import { formatNumber } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { endOfDay, type Plan } from '../pricing/api';

/**
 * Unified free plan (the owner, 2026-12-02): one free plan, for ever, whose tools the owner switches here —
 * for every free student at once — plus the welcome coins and «hide the free plan from new sign-ups».
 * And the launch offer: a plan as a gift for whoever signs up between two dates. Both audited on the server.
 * Texts: product.pricing.admin.freePlan.* and .offer.*
 */
const T = 'product.pricing.admin';
export const FREE_TOOLS = ['coins', 'library', 'notebook', 'audio', 'report', 'review', 'cover_upload'] as const;
type Tool = typeof FREE_TOOLS[number];

export function FreePlanCard() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const [tools, setTools] = useState<Record<Tool, boolean> | null>(null);
  const [welcome, setWelcome] = useState('300');
  const [blocked, setBlocked] = useState(0);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void Promise.resolve(client.rpc('admin_free_plan')).then(({ data, error }) => {
      if (!alive) return;
      if (error || !data) { setFailed(true); return; }
      const d = data as { signup_open: boolean; tools: Record<string, boolean>; welcome_coins: number; blocked: number };
      setOpen(d.signup_open !== false);
      setTools(Object.fromEntries(FREE_TOOLS.map((k) => [k, d.tools?.[k] === true])) as Record<Tool, boolean>);
      setWelcome(String(d.welcome_coins ?? 0)); setBlocked(Number(d.blocked ?? 0));
    });
    return () => { alive = false; };
  }, [client]);
  if (failed) return null;
  const save = async () => {
    const n = Number(welcome);
    if (!Number.isInteger(n) || n < 0 || n > 5000 || welcome.trim() === '') { setBad(true); return; }
    setBad(false); setBusy(true);
    const { error } = await client.rpc('admin_free_plan_set', { p_signup_open: open, p_tools: tools, p_welcome: n });
    setBusy(false);
    toast.show(t(error ? `${T}.freePlan.failed` : `${T}.freePlan.saved`), error ? 'error' : 'success');
  };
  return (
    <Card title={t(`${T}.freePlan.title`)} headingLevel={2} data-testid="free-plan-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.freePlan.desc`)}</p>
        {tools && (
          <>
            <Checkbox label={t(`${T}.freePlan.signupOpen`)} checked={open} onChange={(e: ChangeEvent<HTMLInputElement>) => setOpen(e.target.checked)} data-testid="free-signup-open" />
            <p className="ad-small ad-muted">{t(`${T}.freePlan.signupHint`, { n: formatNumber(blocked, fmt) })}</p>
            <p className="ad-small"><strong>{t(`${T}.freePlan.toolsTitle`)}</strong></p>
            {FREE_TOOLS.map((k) => (
              <Checkbox key={k} label={t(`${T}.freePlan.tools.${k}`)} checked={tools[k]} data-testid={`free-tool-${k}`}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setTools({ ...tools, [k]: e.target.checked })} />
            ))}
            <p className="ad-small ad-muted">{t(`${T}.freePlan.toolsHint`)}</p>
            <TextField name="free-welcome" dir="ltr" inputMode="numeric" label={t(`${T}.freePlan.welcome`)} hint={t(`${T}.freePlan.welcomeHint`)} value={welcome}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { setWelcome(e.target.value.replace(/[^\d]/g, '')); setBad(false); }}
              error={bad ? t(`${T}.freePlan.welcomeRange`) : undefined} data-testid="free-welcome" />
            <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="free-plan-save">{t(`${T}.save`)}</Button></div>
          </>
        )}
      </div>
    </Card>
  );
}

const ymd = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Hebron' }) : '');
const startOfDay = (d: string): string | null => (d ? new Date(`${d}T00:00:00`).toISOString() : null);

export function LaunchOfferCard({ plans }: { plans: Plan[] }) {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [loaded, setLoaded] = useState(false);
  const [on, setOn] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [days, setDays] = useState('30');
  const [plan, setPlan] = useState('');
  const [textAr, setTextAr] = useState('');
  const [textEn, setTextEn] = useState('');
  const [joined, setJoined] = useState(0);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const { data, error } = await client.rpc('admin_launch_offer');
    if (error || !data) return;
    const d = data as Record<string, unknown>;
    setOn(d.on === true); setFrom(ymd(d.from as string | null)); setTo(ymd(d.to as string | null)); setDays(String(d.days ?? 30));
    setPlan(String(d.plan ?? '')); setTextAr(String(d.text_ar ?? '')); setTextEn(String(d.text_en ?? ''));
    setJoined(Number(d.joined ?? 0)); setRunning(d.running === true); setLoaded(true);
  };
  useEffect(() => { void load(); }, [client]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!loaded) return null;
  const visible = plans.filter((p) => p.visible);
  const save = async () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 90) { setErr('days'); return; }
    if (on && (!from || !to || to < from || !plan)) { setErr('dates'); return; }
    if (!textAr.trim() || !textEn.trim()) { setErr('text'); return; }
    setErr(null); setBusy(true);
    const { error } = await client.rpc('admin_launch_offer_set', { p_on: on, p_from: startOfDay(from), p_to: endOfDay(to), p_days: n, p_plan: plan || null, p_text_ar: textAr, p_text_en: textEn });
    setBusy(false);
    toast.show(t(error ? `${T}.offer.failed` : `${T}.offer.saved`), error ? 'error' : 'success');
    if (!error) await load();
  };
  return (
    <Card title={t(`${T}.offer.title`)} headingLevel={2} data-testid="launch-offer-card">
      <div className="ad-stack">
        <p className="ad-small ad-muted">{t(`${T}.offer.desc`)}</p>
        <p className="ad-small" data-testid="launch-offer-state">{t(running ? `${T}.offer.running` : `${T}.offer.notRunning`, { n: formatNumber(joined, fmt) })}</p>
        <Checkbox label={t(`${T}.offer.on`)} checked={on} onChange={(e: ChangeEvent<HTMLInputElement>) => setOn(e.target.checked)} data-testid="launch-offer-on" />
        <TextField name="offer-from" type="date" dir="ltr" label={t(`${T}.offer.from`)} value={from} onChange={(e: ChangeEvent<HTMLInputElement>) => setFrom(e.target.value)} data-testid="launch-offer-from" />
        <TextField name="offer-to" type="date" dir="ltr" label={t(`${T}.offer.to`)} value={to} onChange={(e: ChangeEvent<HTMLInputElement>) => setTo(e.target.value)}
          error={err === 'dates' ? t(`${T}.offer.datesError`) : undefined} data-testid="launch-offer-to" />
        <Select label={t(`${T}.offer.plan`)} value={plan} onChange={(e: ChangeEvent<HTMLSelectElement>) => setPlan(e.target.value)} data-testid="launch-offer-plan"
          options={[{ value: '', label: t(`${T}.offer.pickPlan`) }, ...visible.map((p) => ({ value: p.id, label: settings.language === 'en' ? p.nameEn : p.nameAr }))]} />
        <TextField name="offer-days" dir="ltr" inputMode="numeric" label={t(`${T}.offer.days`)} value={days} onChange={(e: ChangeEvent<HTMLInputElement>) => setDays(e.target.value.replace(/[^\d]/g, ''))}
          error={err === 'days' ? t(`${T}.offer.daysError`) : undefined} data-testid="launch-offer-days" />
        <TextArea name="offer-text-ar" label={t(`${T}.offer.textAr`)} hint={t(`${T}.offer.textHint`)} value={textAr} maxLength={300} rows={2}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setTextAr(e.target.value)} error={err === 'text' && !textAr.trim() ? t(`${T}.offer.textError`) : undefined} />
        <TextArea name="offer-text-en" dir="ltr" label={t(`${T}.offer.textEn`)} value={textEn} maxLength={300} rows={2}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setTextEn(e.target.value)} error={err === 'text' && !textEn.trim() ? t(`${T}.offer.textError`) : undefined} />
        <div><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="launch-offer-save">{t(`${T}.save`)}</Button></div>
      </div>
    </Card>
  );
}
