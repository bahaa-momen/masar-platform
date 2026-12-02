import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Checkbox, Modal, TextField, useToast } from '../../src/components/ui';
import { formatNumber, formatPercent, localeTag } from '../../src/lib/format';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import './ai.css';
import { AiLab } from './AiLab';
import { AiCostsCard, StudentCoinsBox } from './Coins';
import { SttSettings } from './SttSettings';

/**
 * Phase 9B — the AI assistant for the owner (plan docs/phase9-plan.md §9B; D-07 a, Q-72 a).
 *   AiSettings (Settings, settings.manage): on/off, the monthly limit per student, the platform's
 *   monthly budget; whether the provider key is set on the server (the Edge Function answers true /
 *   false — the key never comes here); a real connection test; this month's totals. Numbers only.
 *   StudentAi (a student's page, users.view): her use this month as a percentage of her limit; the
 *   owner sets her own limit (with an optional reason) or puts her back on the general one.
 * Every change goes through an owner-only database function that writes the audit log. Staff never
 * see what a student asked or what she was answered (none of it is stored by 9B).
 */
const A = 'product.admin.ai';
const dollars = (cents: number) => Math.round(cents) / 100;
const toCents = (text: string, max: number): number | null => {
  const v = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(v) || v < 0 || v > max) return null;
  return Math.round(v * 100);
};

interface Settings { enabled: boolean; monthly_cents: number; budget_cents: number; month_micros: number; month_calls: number; month_failed: number; month_students: number; month_test_micros: number }
type Health = 'checking' | 'set' | 'missing' | 'unreachable';
type TestResult = { ok: true; reply: string; input: number; output: number; cost: number } | { ok: false; code: string; provider?: string };

/** The function's answer for a non-2xx call: its JSON error body, if it sent one. */
async function errorBody(e: unknown): Promise<{ error?: string; provider?: string }> {
  const ctx = (e as { context?: { json?: () => Promise<unknown> } } | null)?.context;
  try { return (await ctx?.json?.()) as { error?: string; provider?: string } ?? {}; } catch { return {}; }
}

export function AiSettings() {
  const { t, fmt } = useApp();
  const { reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [failed, setFailed] = useState(false);
  const [on, setOn] = useState(false);
  const [monthly, setMonthly] = useState('');
  const [budget, setBudget] = useState('');
  const [errs, setErrs] = useState<{ monthly?: string; budget?: string }>({});
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<Health>('checking');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const usd = (micros: number) => new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(micros / 1e6);
  const load = useCallback(async () => {
    const { data, error } = await client.rpc('admin_ai_settings');
    if (error || !data) { setFailed(true); return; }
    const v = data as Settings;
    setS(v); setFailed(false); setOn(Boolean(v.enabled)); setMonthly(String(dollars(v.monthly_cents))); setBudget(String(dollars(v.budget_cents)));
  }, [client]);
  const check = useCallback(async () => {
    setHealth('checking');
    try {
      const { data, error } = await client.functions.invoke('ai', { body: { op: 'health' } });
      setHealth(error || !data ? 'unreachable' : (data as { configured?: boolean }).configured ? 'set' : 'missing');
    } catch { setHealth('unreachable'); }
  }, [client]);
  useEffect(() => { void load(); void check(); }, [load, check]);
  const save = async () => {
    const m = toCents(monthly, 100); const b = toCents(budget, 10000);
    const e = { monthly: m === null ? t(`${A}.rangeMonthly`) : undefined, budget: b === null ? t(`${A}.rangeBudget`) : undefined };
    setErrs(e);
    if (m === null || b === null) return;
    setBusy(true);
    const { error } = await client.rpc('admin_ai_settings_set', { p_enabled: on, p_monthly_cents: m, p_budget_cents: b });
    setBusy(false);
    if (error) { toast.show(t(`${A}.failed`), 'error'); return; }
    toast.show(t(`${A}.saved`), 'success');
    await load();
    reset(); // the audit log shows the change
  };
  const test = async () => {
    setTesting(true); setResult(null);
    try {
      const { data, error } = await client.functions.invoke('ai', { body: { op: 'test' } });
      if (error) { const b = await errorBody(error); setResult({ ok: false, code: b.error ?? 'unreachable', provider: b.provider }); }
      else { const d = data as { reply?: string; input_tokens?: number; output_tokens?: number; cost_micros?: number }; setResult({ ok: true, reply: String(d.reply ?? ''), input: Number(d.input_tokens ?? 0), output: Number(d.output_tokens ?? 0), cost: Number(d.cost_micros ?? 0) }); }
    } catch { setResult({ ok: false, code: 'unreachable' }); }
    setTesting(false);
    await load();
  };
  const KNOWN_ERRORS = ['not_configured', 'provider', 'provider_timeout', 'ai:budget', 'mfa_required', 'forbidden', 'auth', 'unreachable'];
  return (
    <>
    <Card title={t(`${A}.title`)} headingLevel={2} data-testid="ai-settings" data-enabled={s ? String(s.enabled) : ''} data-health={health}>
      {failed ? <p className="ad-small ad-muted" role="alert">{t(`${A}.loadError`)}</p> : !s ? <p className="ad-small ad-muted">{t(`${A}.loading`)}</p> : (
        <div className="ad-stack">
          <p className="ad-small">{t(`${A}.desc`)}</p>
          <dl className="ad-dl">
            <dt>{t(`${A}.key`)}</dt><dd data-testid="ai-key">{t(`${A}.health.${health}`)}</dd>
            <dt>{t(`${A}.model`)}</dt><dd dir="ltr">Claude Haiku 5.5</dd>
          </dl>
          {health === 'missing' && <p className="ad-small ad-muted">{t(`${A}.keyHowTo`)}</p>}
          <Checkbox name="ai-enabled" label={t(`${A}.enabled`)} checked={on} onChange={(e: ChangeEvent<HTMLInputElement>) => setOn(e.currentTarget.checked)} />
          <TextField name="ai-monthly" inputMode="decimal" dir="ltr" label={t(`${A}.monthlyLabel`)} hint={t(`${A}.monthlyHint`)} value={monthly} error={errs.monthly}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setMonthly(e.currentTarget.value)} />
          <TextField name="ai-budget" inputMode="decimal" dir="ltr" label={t(`${A}.budgetLabel`)} hint={t(`${A}.budgetHint`)} value={budget} error={errs.budget}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setBudget(e.currentTarget.value)} />
          <div className="ad-actions"><Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="ai-save">{t(`${A}.save`)}</Button></div>
          <h3 className="ad-ai-subtitle">{t(`${A}.monthTitle`)}</h3>
          <dl className="ad-dl" data-testid="ai-month" data-micros={s.month_micros} data-calls={s.month_calls}>
            <dt>{t(`${A}.monthCost`)}</dt><dd>{usd(Number(s.month_micros))} · {formatPercent(s.budget_cents > 0 ? Math.min(1, Number(s.month_micros) / (s.budget_cents * 10000)) : 1, fmt)} {t(`${A}.ofBudget`)}</dd>
            <dt>{t(`${A}.monthCalls`)}</dt><dd>{formatNumber(Number(s.month_calls), fmt)}{Number(s.month_failed) > 0 ? ` · ${t(`${A}.monthFailed`, { n: formatNumber(Number(s.month_failed), fmt) })}` : ''}</dd>
            <dt>{t(`${A}.monthStudents`)}</dt><dd>{formatNumber(Number(s.month_students), fmt)}</dd>
            <dt>{t(`${A}.monthTests`)}</dt><dd>{usd(Number(s.month_test_micros))}</dd>
          </dl>
          <p className="ad-small ad-muted">{t(`${A}.numbersOnly`)}</p>
          <div className="ad-actions">
            <Button loading={testing} disabledReason={health === 'set' ? undefined : t(`${A}.testNeedsKey`)} onClick={() => { void test(); }} data-testid="ai-test">{t(`${A}.test`)}</Button>
            <Button variant="ghost" onClick={() => { void check(); }} data-testid="ai-recheck">{t(`${A}.recheck`)}</Button>
          </div>
          {result && (result.ok
            ? <p className="ad-small" role="status" data-testid="ai-test-result" data-ok="true">{t(`${A}.testOk`, { reply: result.reply, input: formatNumber(result.input, fmt), output: formatNumber(result.output, fmt), cost: usd(result.cost) })}</p>
            : <p className="ad-small" role="alert" data-testid="ai-test-result" data-ok="false" data-code={result.code}>
                {t(`${A}.testError.${KNOWN_ERRORS.includes(result.code) ? result.code.replace(':', '_') : 'other'}`)}{result.provider ? ` (${result.provider})` : ''}
              </p>)}
        </div>
      )}
    </Card>
    {/* 13N-E: the owner's model lab */}
    {s && <AiCostsCard />}
    {s && <SttSettings />}
    {s && health === 'set' && <AiLab />}
    </>
  );
}

interface StudentInfo { month_micros: number; cap_micros: number; default_cents: number; custom_cents: number | null; reason: string | null }

export function StudentAi({ studentId }: { studentId: string }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { can, reset } = useAdmin();
  const toast = useToast();
  const [info, setInfo] = useState<StudentInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const owner = can('settings.manage');
  const load = useCallback(async () => {
    const { data, error: e } = await client.rpc('admin_student_ai', { p_student: studentId });
    if (e) { setFailed(true); return; }
    setInfo(data as StudentInfo); setFailed(false);
  }, [client, studentId]);
  useEffect(() => { void load(); }, [load]);
  const set = async (cents: number | null) => {
    setBusy(true);
    const { error: e } = await client.rpc('admin_student_ai_cap_set', { p_student: studentId, p_cents: cents, p_reason: cents === null ? null : reason });
    setBusy(false);
    if (e) { toast.show(t(`${A}.failed`), 'error'); return; }
    toast.show(t(cents === null ? `${A}.student.resetDone` : `${A}.student.saved`), 'success');
    setOpen(false);
    await load();
    reset();
  };
  const submit = () => {
    const v = toCents(text, 100);
    if (v === null) { setError(t(`${A}.rangeMonthly`)); return; }
    setError(undefined);
    void set(v);
  };
  const usd = (cents: number) => new Intl.NumberFormat(localeTag(fmt.lang, fmt.numerals), { style: 'currency', currency: 'USD' }).format(cents / 100);
  const share = info ? (Number(info.cap_micros) > 0 ? Math.min(1, Number(info.month_micros) / Number(info.cap_micros)) : 1) : 0;
  return (
    <Card title={t(`${A}.student.title`)} headingLevel={2} data-testid="student-ai" data-share={Math.round(share * 100)} data-custom={info?.custom_cents ?? ''}>
      {failed ? <p className="ad-small ad-muted">{t(`${A}.loadError`)}</p> : !info ? <p className="ad-small ad-muted">{t(`${A}.loading`)}</p> : (
        <div className="ad-stack">
          <dl className="ad-dl">
            <dt>{t(`${A}.student.used`)}</dt><dd>{formatPercent(share, fmt)}</dd>
            <dt>{t(`${A}.student.limit`)}</dt><dd>{usd(Number(info.cap_micros) / 10000)} · {info.custom_cents !== null ? t(`${A}.student.custom`) : t(`${A}.student.general`)}</dd>
            {info.custom_cents !== null && info.reason ? <><dt>{t(`${A}.student.reason`)}</dt><dd>{info.reason}</dd></> : null}
          </dl>
          <p className="ad-small ad-muted">{t(`${A}.student.numbersOnly`)}</p>
          <StudentCoinsBox studentId={studentId} />
          {owner && (
            <div className="ad-actions">
              <Button onClick={() => { setText(String(dollars(info.custom_cents ?? info.default_cents))); setReason(info.reason ?? ''); setError(undefined); setOpen(true); }} data-testid="student-ai-edit">{t(`${A}.student.edit`)}</Button>
              {info.custom_cents !== null && <Button variant="ghost" loading={busy} onClick={() => { void set(null); }} data-testid="student-ai-reset">{t(`${A}.student.reset`)}</Button>}
            </div>
          )}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t(`${A}.student.editTitle`)}
        footer={<>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('admin.common.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={submit} data-testid="student-ai-save">{t(`${A}.save`)}</Button>
        </>}>
        <div className="ad-stack">
          <TextField name="student-ai-usd" inputMode="decimal" dir="ltr" label={t(`${A}.student.label`)} hint={t(`${A}.monthlyHint`)} value={text} error={error}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} />
          <TextField name="student-ai-reason" label={t(`${A}.student.reasonLabel`)} value={reason} maxLength={300}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setReason(e.currentTarget.value)} />
        </div>
      </Modal>
    </Card>
  );
}
