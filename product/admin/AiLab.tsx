import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, TextArea } from '../../src/components/ui';
import { formatNumber } from '../../src/lib/format';
import { useProductAuth } from '../auth/ProductAuth';
import { Markdown } from '../student/assistant/Markdown';

/**
 * 13N-E (plan: the assistant redesign, project docs; N-6) — the owner's model lab. One question, and if she
 * wants one PDF or picture FROM HER OWN DEVICE (never a student's file: D-05), sent to Haiku 5.5,
 * Sonnet 5.5 and Opus 5.5 at once (Fable is left out: too costly). The answers are shown as A / B / C (in her language)
 * in a shuffled order; she picks the best, and only then sees which model wrote each, its tokens, its
 * real cost and its time. Each call is reserved as a "test" (owner only) and counted in the month's
 * test cost. Texts: product.admin.ai.lab.*
 */
const L = 'product.admin.ai.lab';
const MODELS = [
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
];
const MAX_PDF = 10 * 1024 * 1024;
const MAX_IMAGE = 5 * 1024 * 1024;
type Run = { model: string; answer?: string; error?: string; input_tokens?: number; output_tokens?: number; cost_micros?: number; ms?: number; truncated?: boolean };

function readBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result ?? ''); resolve(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

export function AiLab() {
  const { t, fmt, settings } = useApp();
  const { client } = useProductAuth();
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(MODELS.map((m) => m.id)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [choice, setChoice] = useState<number | null>(null);
  const letters = t(`${L}.letters`).split(',');
  const usd = (micros: number) => `$${(micros / 1e6).toFixed(micros < 10000 ? 4 : 3)}`;
  const name = (id: string) => MODELS.find((m) => m.id === id)?.name ?? id;

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0] ?? null;
    setErr('');
    if (f && f.type !== 'application/pdf' && !/^image\/(png|jpeg|webp|gif)$/.test(f.type)) { setErr(t(`${L}.badType`)); setFile(null); return; }
    if (f && f.size > (f.type === 'application/pdf' ? MAX_PDF : MAX_IMAGE)) { setErr(t(`${L}.tooBig`)); setFile(null); return; }
    setFile(f);
  };
  const run = async () => {
    if (!message.trim()) { setErr(t(`${L}.typeFirst`)); return; }
    if (!picked.size) { setErr(t(`${L}.pickModel`)); return; }
    setErr(''); setBusy(true); setRuns(null); setChoice(null);
    try {
      const payload: Record<string, unknown> = { op: 'lab', models: MODELS.filter((m) => picked.has(m.id)).map((m) => m.id), message: message.trim(), lang: settings.language === 'en' ? 'en' : 'ar' };
      if (file) payload.file = { name: file.name, type: file.type, base64: await readBase64(file) };
      const { data, error } = await client.functions.invoke('ai', { body: payload });
      if (error || !data) { setErr(t(`${L}.failed`)); return; }
      const list = ((data as { runs?: Run[] }).runs ?? []);
      const idx = list.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      setRuns(list); setOrder(idx);
    } catch { setErr(t(`${L}.failed`)); } finally { setBusy(false); }
  };
  const total = useMemo(() => (runs ?? []).reduce((a, r) => a + (r.cost_micros ?? 0), 0), [runs]);
  const revealed = choice !== null;

  return (
    <Card title={t(`${L}.title`)} headingLevel={2} data-testid="ai-lab">
      <div className="ad-stack">
        <p className="ad-small">{t(`${L}.desc`)}</p>
        <TextArea name="lab-message" label={t(`${L}.question`)} rows={3} maxLength={4000} dir="auto" value={message} placeholder={t(`${L}.placeholder`)}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setMessage(e.currentTarget.value)} />
        <label className="ad-lab-file">
          <span>{t(`${L}.file`)}</span>
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp,image/gif" onChange={onFile} data-testid="lab-file" />
          <span className="ad-small ad-muted">{file ? `${file.name} · ${formatNumber(Math.ceil(file.size / 1024), fmt)} KB` : t(`${L}.fileHint`)}</span>
        </label>
        <fieldset className="ad-lab-models">
          <legend className="ad-small">{t(`${L}.models`)}</legend>
          {MODELS.map((m) => (
            <Checkbox key={m.id} name={`lab-${m.id}`} label={name(m.id)} checked={picked.has(m.id)}
              onChange={(e: ChangeEvent<HTMLInputElement>) => { const on = e.currentTarget.checked; setPicked((s) => { const x = new Set(s); if (on) x.add(m.id); else x.delete(m.id); return x; }); }} />
          ))}
        </fieldset>
        <p className="ad-small ad-muted">{t(`${L}.costNote`)}</p>
        {err && <p className="ad-small" role="alert" data-testid="lab-error">{err}</p>}
        <div className="ad-actions"><Button variant="primary" loading={busy} onClick={() => { void run(); }} data-testid="lab-run">{t(`${L}.run`)}</Button></div>
        {busy && <p className="ad-small ad-muted" role="status">{t(`${L}.waiting`)}</p>}
        {runs && (
          <div className="ad-lab-results" data-testid="lab-results" data-revealed={revealed}>
            {!revealed && <p className="ad-small">{t(`${L}.blind`)}</p>}
            {order.map((i, k) => {
              const r = runs[i];
              return (
                <section key={i} className="ad-lab-answer" data-chosen={choice === k} data-model={revealed ? r.model : ''} aria-label={t(`${L}.answer`, { letter: letters[k] })}>
                  <header className="ad-lab-head">
                    <strong>{t(`${L}.answer`, { letter: letters[k] })}</strong>
                    {revealed && <Badge tone={choice === k ? 'gold' : 'neutral'}>{name(r.model)}</Badge>}
                    {revealed && r.cost_micros != null && <span className="ad-small ad-muted" dir="ltr">{usd(r.cost_micros)} · {formatNumber(r.input_tokens ?? 0, fmt)} in / {formatNumber(r.output_tokens ?? 0, fmt)} out · {((r.ms ?? 0) / 1000).toFixed(1)}s</span>}
                  </header>
                  {r.error ? <p className="ad-small" role="alert">{t(`${L}.runFailed`)} <code dir="ltr">{r.error}</code></p> : <Markdown text={r.answer ?? ''} className="ad-lab-body" />}
                  {r.truncated && <p className="ad-small ad-muted">{t(`${L}.truncated`)}</p>}
                  {!revealed && !r.error && <div className="ad-actions"><Button size="sm" onClick={() => setChoice(k)} data-testid="lab-pick">{t(`${L}.pick`, { letter: letters[k] })}</Button></div>}
                </section>
              );
            })}
            {revealed && <p className="ad-small" data-testid="lab-total">{t(`${L}.total`, { cost: usd(total) })}</p>}
          </div>
        )}
      </div>
    </Card>
  );
}
