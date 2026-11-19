import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Badge, Button, Card, Checkbox, Select, TextArea, useToast } from '../../src/components/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useAdminText } from '../../src/features/admin/ui';
import { useProductAuth } from '../auth/ProductAuth';
import { startViewAs, type ViewRow } from '../viewas/state';
import { KNOWN_COLS, KNOWN_TABLES, cardOf, clip, courseNames, groupOf, groupTables, needsCourses, type Cell, type Row } from './accessView';
import './access.css';

/**
 * Phase 10D — D-05 (approved by the owner 2026-11-15): the OWNER ALONE may open a student's academic
 * content, READ ONLY, with a written reason, for one hour. No consent from the student and no notice
 * to her for each opening (the owner's decision); the privacy policy and the assistant consent say so
 * in general. Every opening and every read is written to the audit log by the database itself, and
 * that log cannot be changed or deleted. Nothing here can write to a student's data.
 * Nothing is kept in the browser after the window closes (the rows live in this component only).
 *
 * Phase 11G: the same rows, shown readably — sections and names instead of table names, one card per
 * record with its named fields (dates, yes/no, the course's name), and the internal fields folded
 * under "all fields". Showing a course's name needs the student's courses: that is one more read,
 * made through the same function and logged like any other. Still read-only, still the owner alone.
 */
const X = 'product.admin.exceptional';
type Win = { id: string; expiresAt: string; tables: string[] };
type Rows = { table: string; rows: Row[]; count: number };

export function StudentExceptional({ studentId }: { studentId: string }) {
  const { t, when, day, tx } = useAdminText();
  const { me, state } = useAdmin();
  const { client } = useProductAuth();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [win, setWin] = useState<Win | null>(null);
  const [group, setGroup] = useState('');
  const [table, setTable] = useState('');
  const [data, setData] = useState<Rows | null>(null);
  const [courses, setCourses] = useState<Record<string, string> | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { setWin(null); setData(null); setCourses(null); setReason(''); setAck(false); }, [studentId]);
  useEffect(() => {
    if (!win) return undefined;
    const id = window.setInterval(() => tick((x) => x + 1), 30000);
    return () => window.clearInterval(id);
  }, [win]);
  const groups = useMemo(() => groupTables(win?.tables ?? []), [win]);
  if (me?.role !== 'owner') return null; // D-05: the owner alone (the database checks it again)
  const expired = win ? new Date(win.expiresAt).getTime() <= Date.now() : false;
  const tableName = (x: string) => (KNOWN_TABLES.has(x) ? t(`${X}.tables.${x}`) : x);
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
    const first = r.tables?.includes('courses') ? 'courses' : r.tables?.[0] ?? '';
    setWin({ id: r.id, expiresAt: r.expires_at, tables: r.tables ?? [] });
    setTable(first);
    setGroup(first ? groupOf(first) : '');
    setCourses(null);
    toast.show(t(`${X}.opened`), 'success');
  };
  const read = async () => {
    if (!win || !table) return;
    setBusy(true);
    const { data: d, error } = await client.rpc('owner_student_content', { p_window: win.id, p_table: table });
    if (error || !d) { setBusy(false); fail(error); return; }
    const got = d as Rows;
    let names = table === 'courses' ? courseNames(got.rows) : courses;
    if (!names && needsCourses(table, got.rows)) {
      // The course's name instead of its id: one more read of this student's courses, logged like any other.
      const c = await client.rpc('owner_student_content', { p_window: win.id, p_table: 'courses' });
      if (!c.error && c.data) names = courseNames((c.data as Rows).rows);
    }
    setBusy(false);
    if (names) setCourses(names);
    setData(got);
  };
  // Phase 12C (Q-127 a): her own pages with her data, read only. Every table is read through the same function
  // (each read is in the audit log), then the student's pages open on these rows only.
  const seeAsStudent = async () => {
    if (!win) return;
    setBusy(true);
    const tables: Record<string, ViewRow[]> = {};
    const list = [...win.tables];
    for (let i = 0; i < list.length; i += 8) {
      const part = await Promise.all(list.slice(i, i + 8).map((x) => client.rpc('owner_student_content', { p_window: win.id, p_table: x })));
      for (const r of part) {
        if (r.error || !r.data) { setBusy(false); fail(r.error); return; }
        const got = r.data as Rows;
        tables[got.table] = got.rows as ViewRow[];
      }
    }
    const st = state.students.find((x) => x.id === studentId);
    startViewAs({ windowId: win.id, studentId, name: st ? tx(st.name) : '', email: st?.email ?? '', expiresAt: win.expiresAt, tables, back: `#admin/students/${studentId}` });
    setBusy(false);
    window.location.hash = '#app/home';
  };
  const close = async () => {
    if (!win) return;
    setBusy(true);
    const { error } = await client.rpc('owner_access_close', { p_id: win.id });
    setBusy(false);
    if (error && !String(error.message).startsWith('state')) { fail(error); return; }
    setWin(null); setData(null); setCourses(null); setReason(''); setAck(false);
    toast.show(t(`${X}.closed`), 'success');
  };
  const show = (c: Cell): string => {
    const v = c.value;
    switch (c.kind) {
      case 'bool': return t(v ? `${X}.yes` : `${X}.no`);
      case 'datetime': return when(String(v));
      case 'date': return day(`${String(v)}T12:00:00`);
      case 'list': return (v as unknown[]).map(String).join('\u060C ');
      case 'json': return clip(JSON.stringify(v));
      case 'course': return courses?.[String(v)] ?? String(v);
      default: return clip(String(v));
    }
  };
  const inGroup = groups.find((g) => g.id === group)?.tables ?? [];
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
            <p className="ad-small ad-muted">{t(`${X}.viewAsHint`)}</p>
            <div className="ad-filters">
              <Select name="access-section" label={t(`${X}.section`)} value={group} options={groups.map((g) => ({ value: g.id, label: t(`${X}.groups.${g.id}`) }))}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => {
                  const g = e.currentTarget.value;
                  setGroup(g); setTable(groups.find((x) => x.id === g)?.tables[0] ?? ''); setData(null);
                }} />
              <Select name="access-table" label={t(`${X}.table`)} value={table} options={inGroup.map((x) => ({ value: x, label: tableName(x) }))}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => { setTable(e.currentTarget.value); setData(null); }} />
            </div>
            <div className="ad-actions">
              <Button variant="primary" icon="eye" onClick={() => void read()} disabled={busy || !table} data-testid="read-access">{t(`${X}.read`)}</Button>
              <Button variant="secondary" icon="eye" onClick={() => void seeAsStudent()} disabled={busy} data-testid="view-as-student">{t(`${X}.viewAs`)}</Button>
              <Button variant="secondary" icon="lock" onClick={() => void close()} disabled={busy} data-testid="close-access">{t(`${X}.close`)}</Button>
            </div>
            {data && (
              <div className="ad-stack" data-testid="access-rows" data-count={data.count}>
                <p className="ad-small ad-muted">{t(`${X}.count`, { n: data.count, table: tableName(data.table) })}</p>
                {data.table === 'files' && <p className="ad-small ad-muted">{t(`${X}.filesNote`)}</p>}
                {!data.rows.length ? <p className="ad-small ad-muted">{t(`${X}.none`)}</p> : (
                  <>
                    <ol className="xa-list">
                      {data.rows.map((r, i) => {
                        const card = cardOf(r);
                        return (
                          <li key={String(r.id ?? i)} className="xa-card" data-testid="access-card">
                            <h3 className="xa-card__title" dir="auto"><bdi>{card.title ?? t(`${X}.untitled`, { n: i + 1 })}</bdi></h3>
                            {card.main.length > 0 && (
                              <dl className="xa-fields">
                                {card.main.map((c) => (
                                  <div key={c.col} className="xa-field" data-col={c.col}>
                                    <dt>{t(`${X}.cols.${c.col}`)}</dt>
                                    <dd dir="auto"><bdi>{show(c)}</bdi></dd>
                                  </div>
                                ))}
                              </dl>
                            )}
                            {card.more.length > 0 && (
                              <details className="xa-more">
                                <summary>{t(`${X}.more`, { n: card.more.length })}</summary>
                                <dl className="xa-fields xa-fields--raw">
                                  {card.more.map((c) => (
                                    <div key={c.col} className="xa-field" data-col={c.col}>
                                      <dt dir="ltr">{KNOWN_COLS.has(c.col) ? t(`${X}.cols.${c.col}`) : c.col}</dt>
                                      <dd dir="auto"><bdi>{show(c)}</bdi></dd>
                                    </div>
                                  ))}
                                </dl>
                              </details>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                    <p className="ad-small ad-muted">{t(`${X}.codesNote`)}</p>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
