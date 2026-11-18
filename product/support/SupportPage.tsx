import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Select, TextArea, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { AuthShell } from '../../src/features/auth/AuthShell';
import { useAuth } from '../../src/services/auth';
import { formatDate, formatTime } from '../../src/lib/format';
import { useAccount, useProductAuth } from '../auth/ProductAuth';
import { pingUsage } from '../usage';
import {
  FEEDBACK_TYPES, MAX_FILES, attachFiles, attachmentUrl, canReopen, categoryName, closeTicket, closesOn, errorOf, fileProblem,
  loadCategories, loadMyFeedback, loadMyTickets, loadThread, openTicket, replyTicket, seenTicket, sendFeedback,
  type Attachment, type Category, type FeedbackKind, type MyFeedback, type MyTicket, type Msg, type TicketState,
} from './api';
import './support.css';

/**
 * Phase 10C — the student's support page (#support, #support/new, #support/<id>, #support/feedback).
 * Open in every account state (Q-77 a: pending, read-only, locked, suspended): a student can always
 * write to support. Internal notes never reach her (the database hides them). Files: images or PDF,
 * up to 3 × 5 MB (Q-81 a). Feedback stays with the team (Q-84 a).
 */
const S = 'product.student.support';
const TONE: Record<TicketState, 'warning' | 'brand' | 'success' | 'neutral'> = { open: 'warning', pending: 'brand', resolved: 'success', closed: 'neutral' };
const UUID = /^[0-9a-f-]{36}$/;

export function SupportPage({ path }: { path: string }) {
  const { t, brandName } = useApp();
  const { session } = useAuth();
  const account = useAccount();
  const view = path === '' ? 'list' : path === 'new' ? 'new' : path === 'feedback' ? 'feedback' : UUID.test(path) ? 'ticket' : 'list';
  const title = t(`${S}.titles.${view}`);
  useEffect(() => { document.title = t(`${S}.pageTitle`, { page: title, name: brandName }); }, [t, title, brandName]);
  // Phase 10D (Q-85 b): the anonymous daily counter
  const signedStudent = Boolean(session) && !account?.staffRole;
  useEffect(() => { if (signedStudent) pingUsage('support'); }, [signedStudent]);

  if (!session) {
    return (
      <AuthShell title={t(`${S}.title`)} lead={t(`${S}.signedOut`)}>
        <a className="ui-btn ui-btn--primary ui-btn-link" href="#login"><span className="ui-btn__label">{t(`${S}.login`)}</span></a>
      </AuthShell>
    );
  }
  if (account?.staffRole) {
    return (
      <AuthShell title={t(`${S}.title`)} lead={t(`${S}.staffOnly`)}>
        <a className="ui-btn ui-btn--primary ui-btn-link" href="#admin/support"><span className="ui-btn__label">{t(`${S}.toAdmin`)}</span></a>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={title} lead={view === 'list' ? t(`${S}.lead`) : undefined} wide>
      <nav className="sp-tabs" aria-label={t(`${S}.title`)}>
        {(['list', 'new', 'feedback'] as const).map((v) => (
          <a key={v} href={v === 'list' ? '#support' : `#support/${v}`} className="sp-tab" aria-current={view === v ? 'page' : undefined}>{t(`${S}.tabs.${v}`)}</a>
        ))}
        <a href="#account" className="sp-tab">{t(`${S}.tabs.account`)}</a>
      </nav>
      {view === 'list' && <TicketList />}
      {view === 'new' && <NewTicket />}
      {view === 'ticket' && <TicketView id={path} />}
      {view === 'feedback' && <FeedbackBox />}
    </AuthShell>
  );
}

function useWhen() {
  const { fmt } = useApp();
  return useCallback((iso: string) => { const d = new Date(iso); return `${formatDate(d, fmt, 'short')} ${formatTime(d, fmt)}`; }, [fmt]);
}

function useCategories() {
  const { client } = useProductAuth();
  const [cats, setCats] = useState<Category[] | null>(null);
  useEffect(() => {
    let live = true;
    loadCategories(client).then((c) => { if (live) setCats(c); }, () => { if (live) setCats([]); });
    return () => { live = false; };
  }, [client]);
  return cats;
}

function StatusBadge({ s }: { s: TicketState }) {
  const { t } = useApp();
  return <Badge tone={TONE[s]}>{t(`${S}.status.${s}`)}</Badge>;
}

function TicketList() {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const when = useWhen();
  const cats = useCategories();
  const [list, setList] = useState<MyTicket[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadMyTickets(client).then((l) => { if (live) setList(l); }, () => { if (live) { setFailed(true); setList([]); } });
    return () => { live = false; };
  }, [client]);
  if (list === null) return <p className="pub-muted" role="status">{t(`${S}.loading`)}</p>;
  if (failed) return <p className="pub-muted" role="alert">{t(`${S}.loadError`)}</p>;
  if (!list.length) {
    return <EmptyState icon="ticket" title={t(`${S}.empty`)} description={t(`${S}.emptyDesc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href="#support/new"><span className="ui-btn__label">{t(`${S}.tabs.new`)}</span></a>} />;
  }
  return (
    <ul className="sp-list" data-testid="my-tickets">
      {list.map((k) => (
        <li key={k.id} className="sp-item" data-ticket={k.id} data-unread={k.unread || undefined}>
          <a href={`#support/${k.id}`} className="sp-item__subject"><bdi>{k.subject}</bdi></a>
          <span className="sp-item__meta">
            <StatusBadge s={k.status} />
            {k.unread && <Badge tone="gold">{t(`${S}.newReply`)}</Badge>}
            <span className="pub-muted">{categoryName(cats?.find((c) => c.id === k.categoryId), settings.language)} · {when(k.updatedAt)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function FilePicker({ files, onChange, disabled }: { files: File[]; onChange: (f: File[]) => void; disabled?: boolean }) {
  const { t } = useApp();
  const [problem, setProblem] = useState<string | null>(null);
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.currentTarget.files ?? []);
    e.currentTarget.value = '';
    const all = [...files, ...chosen];
    const bad = all.map((f) => fileProblem(f)).find(Boolean);
    if (all.length > MAX_FILES) { setProblem(t(`${S}.files.tooMany`, { n: MAX_FILES })); return; }
    if (bad) { setProblem(t(`${S}.files.${bad}`)); return; }
    setProblem(null);
    onChange(all);
  };
  return (
    <div className="sp-files">
      <label className="ui-label" htmlFor="sp-file">{t(`${S}.files.label`)}</label>
      <p className="pub-muted sp-small" id="sp-file-hint">{t(`${S}.files.hint`, { n: MAX_FILES })}</p>
      <input id="sp-file" name="files" type="file" multiple accept="image/*,application/pdf" onChange={pick} disabled={disabled || files.length >= MAX_FILES}
        aria-describedby="sp-file-hint" aria-invalid={problem ? true : undefined} />
      {problem && <p className="sp-error" role="alert">{problem}</p>}
      {!!files.length && (
        <ul className="sp-chosen">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}><bdi>{f.name}</bdi>{' '}
              <button type="button" className="sp-link" onClick={() => onChange(files.filter((_, j) => j !== i))}>{t(`${S}.files.remove`)}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewTicket() {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const cats = useCategories();
  const active = useMemo(() => (cats ?? []).filter((c) => c.active), [cats]);
  const [cat, setCat] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return; // 12A: a second Enter/click while sending does not open a second ticket
    const bad: Record<string, string> = {};
    if (!cat) bad.category = t(`${S}.errors.category`);
    if (subject.trim().length < 3) bad.subject = t(`${S}.errors.subject`);
    if (!body.trim()) bad.body = t(`${S}.errors.body`);
    setErr(bad);
    if (Object.keys(bad).length) return;
    setBusy(true);
    try {
      const r = await openTicket(client, cat, subject, body);
      const failed = files.length ? await attachFiles(client, r.message, files) : 0;
      toast.show(failed ? t(`${S}.files.someFailed`, { n: failed }) : t(`${S}.sent`), failed ? 'error' : 'success');
      window.location.hash = `#support/${r.ticket}`;
    } catch (x) {
      const [code, field] = errorOf(x);
      if (code === 'invalid' && field) setErr({ [field]: t(`${S}.errors.${field}`) });
      else toast.show(t(code === 'limit' ? `${S}.errors.limit_${field || 'daily'}` : `${S}.errors.generic`), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t(`${S}.newTitle`)} headingLevel={2}>
      <form className="sp-form" onSubmit={(e: FormEvent) => void submit(e)} noValidate>
        <Select name="category" label={t(`${S}.category`)} value={cat} placeholder={cats === null ? t(`${S}.loading`) : t(`${S}.categoryPick`)}
          options={active.map((c) => ({ value: c.id, label: categoryName(c, settings.language) }))} error={err.category} required
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setCat(e.currentTarget.value)} />
        <TextField name="subject" label={t(`${S}.subject`)} value={subject} maxLength={120} error={err.subject} required
          onChange={(e: ChangeEvent<HTMLInputElement>) => setSubject(e.currentTarget.value)} />
        <TextArea name="body" label={t(`${S}.body`)} hint={t(`${S}.bodyHint`)} value={body} rows={5} maxLength={4000} error={err.body} required
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setBody(e.currentTarget.value)} />
        <FilePicker files={files} onChange={setFiles} disabled={busy} />
        <div className="sp-actions"><Button type="submit" variant="primary" icon="ticket" disabled={busy} data-testid="open-ticket">{t(busy ? `${S}.sending` : `${S}.send`)}</Button></div>
      </form>
    </Card>
  );
}

function TicketView({ id }: { id: string }) {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const when = useWhen();
  const cats = useCategories();
  const [tk, setTk] = useState<MyTicket | null | undefined>(undefined);
  const [thread, setThread] = useState<{ messages: Msg[]; files: Attachment[] } | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const list = await loadMyTickets(client);
      const found = list.find((k) => k.id === id) ?? null;
      setTk(found);
      if (found) {
        setThread(await loadThread(client, id));
        if (found.unread) await seenTicket(client, id);
      }
    } catch {
      setTk(null);
    }
  }, [client, id]);
  useEffect(() => { void load(); }, [load]);

  if (tk === undefined) return <p className="pub-muted" role="status">{t(`${S}.loading`)}</p>;
  if (tk === null) {
    return <EmptyState icon="ticket" title={t(`${S}.notFound`)} description={t(`${S}.notFoundDesc`)}
      action={<a className="ui-btn ui-btn--secondary ui-btn-link" href="#support"><span className="ui-btn__label">{t(`${S}.tabs.list`)}</span></a>} />;
  }
  const reopenable = canReopen(tk);
  const due = closesOn(tk);
  const send = async () => {
    if (busy) return;
    if (!body.trim()) { setErr(t(`${S}.errors.body`)); return; }
    setErr(null);
    setBusy(true);
    try {
      const msg = await replyTicket(client, id, body);
      const failed = files.length ? await attachFiles(client, msg, files) : 0;
      setBody(''); setFiles([]);
      toast.show(failed ? t(`${S}.files.someFailed`, { n: failed }) : t(tk.status === 'closed' ? `${S}.reopened` : `${S}.replied`), failed ? 'error' : 'success');
      await load();
    } catch (x) {
      const [code, field] = errorOf(x);
      toast.show(t(code === 'state' ? `${S}.errors.closed` : code === 'limit' ? `${S}.errors.limit_${field || 'daily'}` : `${S}.errors.generic`), 'error');
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try { await closeTicket(client, id); toast.show(t(`${S}.closedOk`), 'success'); await load(); } catch { toast.show(t(`${S}.errors.generic`), 'error'); } finally { setBusy(false); }
  };
  const open = async (a: Attachment) => {
    try { window.open(await attachmentUrl(client, a), '_blank', 'noopener'); } catch { toast.show(t(`${S}.files.openError`), 'error'); }
  };
  return (
    <div className="sp-stack" data-testid="ticket-view" data-status={tk.status}>
      <Card title={tk.subject} headingLevel={2}>
        <p className="sp-meta"><StatusBadge s={tk.status} /> <span className="pub-muted">{categoryName(cats?.find((c) => c.id === tk.categoryId), settings.language)} · {when(tk.createdAt)}</span></p>
        <p className="pub-muted sp-small" data-testid="ticket-hint">
          {tk.status === 'resolved' && due ? t(`${S}.hint.resolved`, { date: when(due.toISOString()) })
            : tk.status === 'closed' ? t(reopenable ? `${S}.hint.closedReopen` : `${S}.hint.closedNew`)
            : t(`${S}.hint.${tk.status}`)}
        </p>
        <ol className="sp-thread" data-testid="student-thread">
          {(thread?.messages ?? []).map((m) => {
            const mine = thread?.files.filter((f) => f.messageId === m.id) ?? [];
            return (
              <li key={m.id} className={m.authorKind === 'staff' ? 'sp-msg is-staff' : 'sp-msg'}>
                <p className="sp-msg__meta"><strong>{t(m.authorKind === 'staff' ? `${S}.fromSupport` : `${S}.fromMe`)}</strong> · {when(m.at)}</p>
                <p className="sp-msg__body"><bdi>{m.body}</bdi></p>
                {!!mine.length && (
                  <ul className="sp-chosen">
                    {mine.map((a) => <li key={a.id}><button type="button" className="sp-link" onClick={() => void open(a)} data-testid="my-file"><bdi>{a.name}</bdi></button></li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      </Card>
      {reopenable ? (
        <Card title={t(tk.status === 'closed' ? `${S}.reopenTitle` : `${S}.replyTitle`)} headingLevel={2}>
          <div className="sp-form">
            <TextArea name="reply" label={t(`${S}.reply`)} value={body} rows={4} maxLength={4000} error={err ?? undefined}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setBody(e.currentTarget.value)} />
            <FilePicker files={files} onChange={setFiles} disabled={busy} />
            <div className="sp-actions">
              <Button variant="primary" icon="chat" onClick={() => void send()} disabled={busy} data-testid="send-student-reply">{t(tk.status === 'closed' ? `${S}.reopen` : `${S}.sendReply`)}</Button>
              {tk.status !== 'closed' && <Button variant="secondary" icon="check" onClick={() => void close()} disabled={busy} data-testid="close-ticket">{t(`${S}.close`)}</Button>}
            </div>
          </div>
        </Card>
      ) : (
        <a className="ui-btn ui-btn--primary ui-btn-link" href="#support/new"><span className="ui-btn__label">{t(`${S}.tabs.new`)}</span></a>
      )}
    </div>
  );
}

function FeedbackBox() {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const when = useWhen();
  const [type, setType] = useState<FeedbackKind>('suggestion');
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<MyFeedback[] | null>(null);
  const load = useCallback(async () => { try { setMine(await loadMyFeedback(client)); } catch { setMine([]); } }, [client]);
  useEffect(() => { void load(); }, [load]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return; // 12A: a second Enter/click while sending does not open a second ticket
    if (type === 'rating' && !rating) { setErr(t(`${S}.fb.errors.rating`)); return; }
    if (type !== 'rating' && body.trim().length < 3) { setErr(t(`${S}.fb.errors.body`)); return; }
    setErr(null);
    setBusy(true);
    try {
      await sendFeedback(client, type, rating || null, body);
      toast.show(t(`${S}.fb.sent`), 'success');
      setBody(''); setRating(0);
      await load();
    } catch (x) {
      const [code] = errorOf(x);
      toast.show(t(code === 'limit' ? `${S}.fb.errors.limit` : `${S}.errors.generic`), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sp-stack">
      <Card title={t(`${S}.fb.title`)} headingLevel={2}>
        <p className="pub-muted sp-small">{t(`${S}.fb.private`)}</p>
        <form className="sp-form" onSubmit={(e: FormEvent) => void submit(e)} noValidate>
          <Select name="fb-type" label={t(`${S}.fb.type`)} value={type} options={FEEDBACK_TYPES.map((v) => ({ value: v, label: t(`${S}.fb.types.${v}`) }))}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => { setType(e.currentTarget.value as FeedbackKind); setErr(null); }} />
          {type === 'rating' && (
            <fieldset className="sp-stars">
              <legend>{t(`${S}.fb.rating`)}</legend>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="sp-star"><input type="radio" name="fb-rating" value={n} checked={rating === n} onChange={() => setRating(n)} /> {n}</label>
              ))}
            </fieldset>
          )}
          <TextArea name="fb-body" label={t(type === 'rating' ? `${S}.fb.bodyOptional` : `${S}.fb.body`)} value={body} rows={4} maxLength={2000} error={err ?? undefined}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setBody(e.currentTarget.value)} />
          <div className="sp-actions"><Button type="submit" variant="primary" icon="star" disabled={busy} data-testid="send-feedback">{t(`${S}.fb.send`)}</Button></div>
        </form>
      </Card>
      <Card title={t(`${S}.fb.mine`)} headingLevel={2}>
        {mine === null ? <p className="pub-muted">{t(`${S}.loading`)}</p> : !mine.length ? <p className="pub-muted">{t(`${S}.fb.none`)}</p> : (
          <ul className="sp-list" data-testid="my-feedback">
            {mine.map((f) => (
              <li key={f.id} className="sp-item">
                <span className="sp-item__subject">{t(`${S}.fb.types.${f.type}`)}{f.rating ? ` · ${f.rating}/5` : ''}</span>
                {f.body && <span><bdi>{f.body}</bdi></span>}
                <span className="sp-item__meta"><Badge tone="neutral">{t(`${S}.fb.status.${f.status}`)}</Badge> <span className="pub-muted">{when(f.at)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
