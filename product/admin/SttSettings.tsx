import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Button, Card, Checkbox, TextField, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * 14G — recordings to text, for the owner: which engines students may use (OpenAI, ElevenLabs or
 * both — with both on, the student picks, so the owner can compare on the test account), the longest
 * recording in minutes, and whether each key is set on the server (true / false only; the keys never
 * come here). Saved through an owner-only, audited database function. Texts: product.admin.stt.*
 */
const S = 'product.admin.stt';
const ENGINES = ['openai', 'elevenlabs'] as const;
type Engine = typeof ENGINES[number];

export function SttSettings() {
  const { t } = useApp();
  const { reset } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [on, setOn] = useState<Set<Engine> | null>(null);
  const [max, setMax] = useState('120');
  const [keys, setKeys] = useState<Record<Engine, boolean> | null>(null);
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await client.rpc('admin_stt_settings');
    if (error || !data) { setOn(null); return; }
    const v = data as { providers?: string[]; max_minutes?: number };
    setOn(new Set((v.providers ?? []).filter((x): x is Engine => x === 'openai' || x === 'elevenlabs')));
    setMax(String(v.max_minutes ?? 120));
  }, [client]);
  useEffect(() => {
    void load();
    void client.functions.invoke('ai', { body: { op: 'health' } }).then(({ data }) => {
      const s = (data as { stt?: Record<Engine, boolean> } | null)?.stt;
      setKeys(s ? { openai: Boolean(s.openai), elevenlabs: Boolean(s.elevenlabs) } : null);
    }).catch(() => setKeys(null));
  }, [client, load]);
  if (!on) return null;
  const save = async () => {
    const m = Number(max.trim());
    if (!Number.isInteger(m) || m < 10 || m > 240) { setErr(t(`${S}.range`)); return; }
    setErr(undefined); setBusy(true);
    const { error } = await client.rpc('admin_stt_settings_set', { p_providers: [...on], p_max_minutes: m });
    setBusy(false);
    if (error) { toast.show(t(`${S}.failed`), 'error'); return; }
    toast.show(t(`${S}.saved`), 'success');
    await load();
    reset();
  };
  return (
    <Card title={t(`${S}.title`)} headingLevel={2} data-testid="stt-settings">
      <p className="ad-small">{t(`${S}.desc`)}</p>
      <fieldset className="ad-fieldset">
        <legend className="ui-field__label">{t(`${S}.engines`)}</legend>
        {ENGINES.map((e) => (
          <div key={e}>
            <Checkbox name={`stt-${e}`} label={t(`${S}.engine.${e}`)} checked={on.has(e)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => { const v = ev.currentTarget.checked; setOn((s) => { const x = new Set(s); if (v) x.add(e); else x.delete(e); return x; }); }}
              data-testid={`stt-${e}`} />
            <p className="ad-small ad-muted" data-testid={`stt-key-${e}`} data-set={keys ? String(keys[e]) : ''}>
              {keys === null ? t(`${S}.keyUnknown`) : keys[e] ? t(`${S}.keySet`) : t(`${S}.keyMissing`, { name: e === 'openai' ? 'OPENAI_API_KEY' : 'ELEVENLABS_API_KEY' })}
            </p>
          </div>
        ))}
      </fieldset>
      <TextField name="stt-max" label={t(`${S}.max`)} inputMode="numeric" value={max} error={err} onChange={(e: ChangeEvent<HTMLInputElement>) => setMax(e.currentTarget.value)} data-testid="stt-max" />
      <Button variant="primary" loading={busy} disabledReason={on.size ? undefined : t(`${S}.pickOne`)} onClick={() => { void save(); }} data-testid="stt-save">{t(`${S}.save`)}</Button>
    </Card>
  );
}
