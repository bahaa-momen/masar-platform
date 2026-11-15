import { useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Badge, Button, Card, Checkbox, Select, TextArea, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';

/**
 * Phase 10D — D-05 (approved by the owner 2026-11-15): the OWNER ALONE may open a student's academic
 * content, READ ONLY, with a written reason, for one hour. No consent from the student and no notice
 * to her for each opening (the owner's decision); the privacy policy and the assistant consent say so
 * in general. Every opening and every read is written to the audit log by the database itself, and
 * that log cannot be changed or deleted. Nothing here can write to a student's data.
 * Nothing is kept in the browser after the window closes (the rows live in this component only).
 */
const X = 'product.admin.exceptional';
type Win = { id: string; expiresAt: string; tables: string[] };
type Rows = { table: string; rows: Array<Record<string, unknown>>; count: number };
const short = (v: unknown) => {
  const s = v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
};
const HIDDEN = new Set(['owner']);

export function StudentExceptional({ studentId }: { studentId: string }) {
  const { t, when } = useAdminText();
  const { me } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [win, setWin] = useState<Win | null>(null);
  const [table, setTable] = useState('');
  const [data, setData] = useState<Rows | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { setWin(null); setData(null); setReason(''); setAck(false); }, [studentId]);
  useEffect(() => {
    if (!win) return undefined;
    const id = window.setInterval(() => tick((x) => x + 1), 30000);
    return () => window.clearInterval(id);
  }, [win]);
  if (me?.role !== 'owner') return null; // D-05: the owner alone (the database checks it again)
  const expired = win ? new Date(win.expiresAt).getTime() <= Date.now() : false;
  const fail = (e: { message?: string } | null) => {
    const m = String(e?.message ?? '');
    toast.show(t(m.startsWith('state') ? `${X}.expired` : m.startsWith('mfa') ? `${X}.mfa` : `${X}.error`), 'error');
  };
  const open = async () => {
    if (reason.trim().length < 10) { setErr(t(`${X}.reasonShort`)); return; }
    if (!ack) { setErr(t(`${X}.ackNeeded`)); return; }
    setErr(null);
    setBusy(true);
    const { data: d, error } = await client.rpc('owner_access_open', { p_student: studentId, p_reason: reason });
    setBusy(false);
    if (error || !d) { fail(error); return; }
    const r = d as { id: string; expires_at: string; tables: string[] };
    setWin({ id: r.id, expiresAt: r.expires_at, tables: r.tables ?? [] });
    setTable(r.tables?.includes('courses') ? 'courses' : r.tables?.[0] ?? '');
    toast.show(t(`${X}.opened`), 'success');
  };
  const read = async () => {
    if (!win || !table) return;
    setBusy(true);
    const { data: d, error } = await client.rpc('owner_student_content', { p_window: win.id, p_table: table });
    setBusy(false);
    if (error || !d) { fail(error); return; }
    setData(d as Rows);
  };
  const close = async () => {
    if (!win) return;
    setBusy(true);
    const { error } = await client.rpc('owner_access_close', { p_id: win.id });
    setBusy(false);
    if (error && !String(error.message).startsWith('state')) { fail(error); return; }
    setWin(null); setData(null); setReason(''); setAck(false);
    toast.show(t(`${X}.closed`), 'success');
  };
  return (
    <Card title={t(`${X}.title`)} headingLevel={2} data-testid="exceptional-access">
      <div className="ad-stack">
        <p className="ad-small">{t(`${X}.desc`)}</p>
        {!win || expired ? (
          <>
            {expired && <p className="ad-small" role="status">{t(`${X}.expired`)}</p>}
            <TextArea name="access-reason" label={t(`${X}.reason`)} hint={t(`${X}.reasonHint`)} value={reason} rows={3} maxLength={1000}
              error={err ?? undefined} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setReason(e.currentTarget.value)} />
            <Checkbox name="access-ack" label={t(`${X}.ack`)} checked={ack} onChange={(e: ChangeEvent<HTMLInputElement>) => setAck(e.currentTarget.checked)} />
            <div className="ad-actions"><Button variant="danger" icon="eye" onClick={() => void open()} disabled={busy} data-testid="open-access">{t(`${X}.open`)}</Button></div>
          </>
        ) : (
          <>
            <p className="ad-small"><Badge tone="warning">{t(`${X}.openBadge`)}</Badge> {t(`${X}.until`, { time: when(win.expiresAt) })}</p>
            <div className="ad-filters">
              <Select name="access-table" label={t(`${X}.table`)} value={table} options={win.tables.map((x) => ({ value: x, label: x }))}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => { setTable(e.currentTarget.value); setData(null); }} />
            </div>
            <div className="ad-actions">
              <Button variant="primary" icon="eye" onClick={() => void read()} disabled={busy || !table} data-testid="read-access">{t(`${X}.read`)}</Button>
              <Button variant="secondary" icon="lock" onClick={() => void close()} disabled={busy} data-testid="close-access">{t(`${X}.close`)}</Button>
            </div>
            {data && (
              <div className="ad-stack" data-testid="access-rows" data-count={data.count}>
                <p className="ad-small ad-muted">{t(`${X}.count`, { n: data.count, table: data.table })}</p>
                {!data.rows.length ? <p className="ad-small ad-muted">{t(`${X}.none`)}</p> : (
                  <ol className="ad-stack">
                    {data.rows.map((r, i) => (
                      <li key={String(r.id ?? i)}>
                        <dl className="ad-dl" dir="auto">
                          {Object.entries(r).filter(([k]) => !HIDDEN.has(k)).map(([k, v]) => <KeyVal key={k} k={k} v={short(v)} />)}
                        </dl>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function KeyVal({ k, v }: { k: string; v: string }) {
  return <><dt dir="ltr">{k}</dt><dd><bdi>{v}</bdi></dd></>;
}
