import { useEffect, useState } from 'react';
import { Card, Segmented, Table } from '../../src/components/ui';
import { formatNumber, formatPercent } from '../../src/lib/format';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * 14K (B3-5 a), product only: how students rate the assistant — per feature, 👍, 👎, the share of 👍
 * and the reasons given with 👎. Numbers only from admin_ai_feedback (reports.view): never a student,
 * never the content of an answer (D-05).
 */
const F = 'product.admin.aiFeedback';
type Row = { feature: string; up: number; down: number; reasons: Record<string, number> };
const REASONS = ['wrong', 'unclear', 'long', 'short', 'other'];

export function AiFeedbackCard() {
  const { t, fmt } = useAdminText();
  const { client } = useProductAuth();
  const [days, setDays] = useState('30');
  const [rows, setRows] = useState<Row[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setRows(undefined);
    void (async () => {
      const { data, error } = await client.rpc('admin_ai_feedback', { p_days: Number(days) });
      if (!live) return;
      setRows(error ? null : ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({ feature: String(r.feature), up: Number(r.up ?? 0), down: Number(r.down ?? 0), reasons: (r.reasons ?? {}) as Record<string, number> })));
    })();
    return () => { live = false; };
  }, [client, days]);
  const n = (v: number) => formatNumber(v, fmt);
  return (
    <Card title={t(`${F}.title`)} headingLevel={2} data-testid="ai-feedback">
      <p className="ad-small ad-muted">{t(`${F}.desc`)}</p>
      <Segmented legend={t(`${F}.period`)} name="ai-feedback-days" value={days} onChange={setDays} options={['7', '30', '90'].map((d) => ({ value: d, label: t(`${F}.days`, { n: n(Number(d)) }) }))} />
      {rows === undefined && <p className="ad-small ad-muted" role="status">{t(`${F}.loading`)}</p>}
      {rows === null && <p className="ad-small ad-muted" role="alert">{t(`${F}.error`)}</p>}
      {rows && rows.length === 0 && <p className="ad-small ad-muted" data-testid="ai-feedback-empty">{t(`${F}.empty`)}</p>}
      {rows && rows.length > 0 && (
        <Table<Row> caption={t(`${F}.title`)} rowKey={(r) => r.feature} rows={rows}
          columns={[
            { key: 'feature', header: t(`${F}.feature`), render: (r) => t(`${F}.features.${r.feature}`) },
            { key: 'up', header: t(`${F}.up`), numeric: true, render: (r) => n(r.up) },
            { key: 'down', header: t(`${F}.down`), numeric: true, render: (r) => n(r.down) },
            { key: 'share', header: t(`${F}.share`), numeric: true, render: (r) => formatPercent(r.up / Math.max(1, r.up + r.down), fmt) },
            { key: 'reasons', header: t(`${F}.reasons`), render: (r) => REASONS.filter((x) => r.reasons[x]).map((x) => `${t(`product.student.assistant.rate.reason.${x}`)} ${n(r.reasons[x])}`).join(t('student.common.listSep')) || t(`${F}.none`) },
          ]} />
      )}
    </Card>
  );
}
