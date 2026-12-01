import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Modal, Select, TextArea, TextField, useToast } from '../../../src/components/ui';
import { appHref } from '../../../src/features/app/nav';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { AcademicProvider, announceAcademicChange, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  AiError, createTask, deleteConversation, loadConversations, loadFileTexts, loadMessages, loadNotebook, streamChat, zoneOf,
  type AcademicData, type NotebookPage, type ChatAction, type ChatMessage, type ChatSource, type Conversation, type FileTextInfo,
} from '../courses/api';
import { draftDue } from '../planning/model';
import { useInsights } from '../insights/InsightsPages';
import { I, useInsightParams } from '../insights/parts';
import { viewOf } from '../insights/model';
import { ATTACH_IMAGE_MAX, ATTACH_IMAGES, chatError, cleanStored, pageRange } from './model';
import { chatTier } from './tier';
import { CoinIcon } from './CoinIcon';
import { Markdown } from './Markdown';
import { Rate, useRatings } from './Rate';

/** 13N-B: pages sent at most in one turn (the server keeps the same limit). */
const MAX_PAGES = 30;

/**
 * Phase 9D (plan docs/phase9-plan.md §9D; Q-71 a, C-7 a) — the conversation. The assistant answers
 * from HER records only (read by the Edge Function with her own session) and, only when she attaches
 * one, from pages of one of her files. Each answer lists what it relied on (links to her records or to
 * the file's page) and is labelled "generated — may be wrong". It may SUGGEST tasks: nothing is added
 * until she presses "Add" (her own session, as any task she adds). The warnings she sees now are sent
 * as short texts so it can explain them. Conversations are kept in her account (last 200), she deletes
 * them; staff never see them (P-17). Texts: product.student.assistant.chat.*
 */
const C = 'product.student.assistant.chat';
const QUICK = ['today', 'warnings', 'exam'] as const;

/** 13N-C: a draft of cards or a quiz from the conversation's file; a question sent from elsewhere (the quiz, a file's page). */
export type MakeFrom = { what: 'cards' | 'questions'; fileId: string; from: number | null; to: number | null };
export type AskIn = { key: number; text: string; fileId?: string | null; light?: boolean };

/** 14A-2 (P-10): `smallOnly` — the free plan: every question is a small one (no file, no deep explanation). */
export function ChatCard({ onUsed, onMake, ask, coinPrice = null, smallOnly = false }: { onUsed: () => void; onMake?: (m: MakeFrom) => void; ask?: AskIn | null; coinPrice?: number | null; smallOnly?: boolean }) {
  const { t } = useApp();
  return (
    <Card title={t(`${C}.title`)} headingLevel={2} data-testid="ai-chat" className="as-chat-card">
      <AcademicProvider>
        <AcademicGate>{(data) => <Chat data={data} onUsed={onUsed} onMake={onMake} ask={ask ?? null} coinPrice={coinPrice} smallOnly={smallOnly} />}</AcademicGate>
      </AcademicProvider>
    </Card>
  );
}

function Chat({ data, onUsed, onMake, ask, coinPrice, smallOnly }: { data: AcademicData; onUsed: () => void; onMake?: (m: MakeFrom) => void; ask: AskIn | null; coinPrice: number | null; smallOnly: boolean }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const { writeReason } = useAcademic();
  const { ctx, list } = useInsights(data);
  const params = useInsightParams(data);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [convId, setConvId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [texts, setTexts] = useState<FileTextInfo[]>([]);
  const [fileId, setFileId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());
  // 13N-A: the answer while it is written, her message while it is sent, answers cut by the length limit, a stopped answer
  const [live, setLive] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [cut, setCut] = useState<Set<string>>(new Set());
  // 14A: the answers of this visit that Sonnet wrote (they cost coins) — shown under them
  const [deep, setDeep] = useState<Set<string>>(new Set());
  const [stoppedText, setStoppedText] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  // 13N-C (the owner 19:43): one tap and the conversation takes the whole screen, like a chat app; Esc or the button returns
  const [full, setFull] = useState(false);
  // 14H: how deep the explanation goes, English with Arabic; batch 3 (B3-3 b): «use my notes»
  const [level, setLevel] = useState<'simple' | 'normal' | 'advanced'>('normal');
  const [bilingual, setBilingual] = useState(false);
  const [notePages, setNotePages] = useState<string[]>([]);
  const [notebook, setNotebook] = useState<NotebookPage[] | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const openNotes = async () => {
    setNotesOpen((o) => !o);
    if (notebook === null) { try { setNotebook((await loadNotebook()).pages); } catch { setNotebook([]); } }
  };
  const styled = !smallOnly && (level !== 'normal' || bilingual || notePages.length > 0);
  const ratings = useRatings('chat', useMemo(() => msgs.filter((x) => x.role === 'assistant').map((x) => x.id), [msgs]));
  useEffect(() => {
    if (!full) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.ui-modal-backdrop')) setFull(false); };
    window.addEventListener('keydown', onKey);
    (document.querySelector('textarea[name=chat-message]') as HTMLTextAreaElement | null)?.focus();
    return () => { root.style.overflow = before; window.removeEventListener('keydown', onKey); };
  }, [full]);
  const stopper = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement | null>(null);
  const n = (v: number) => formatNumber(v, fmt);

  const readList = useCallback(async () => {
    try { setConvs(await loadConversations()); } catch { setConvs([]); setErr('loadList'); }
  }, []);
  useEffect(() => { void readList(); loadFileTexts().then(setTexts).catch(() => setTexts([])); }, [readList]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [msgs.length, pending, live === null]);

  /** 13N-B: PDFs (read as they are, even a scan), files whose text was read (9A), and her pictures (≤ 5 MB). */
  const readable = useMemo(() => {
    const ok = new Map(texts.filter((x) => x.status === 'ok').map((x) => [x.fileId, x.pageCount]));
    const any = new Map(texts.map((x) => [x.fileId, x.pageCount]));
    return data.files.filter((f) => f.status === 'ready' && (ok.has(f.id) || f.mimeType === 'application/pdf' || (ATTACH_IMAGES.includes(f.mimeType) && f.sizeBytes <= ATTACH_IMAGE_MAX)))
      .map((f) => ({ f, pages: ok.get(f.id) ?? any.get(f.id) ?? 0, image: ATTACH_IMAGES.includes(f.mimeType), pdf: f.mimeType === 'application/pdf' }))
      .sort((a, b) => a.f.name.localeCompare(b.f.name));
  }, [data.files, texts]);
  const chosen = readable.find((x) => x.f.id === fileId);
  const range = chosen && (chosen.image || chosen.pages === 0) ? { ok: true, from: null, to: null } : pageRange(from, to, chosen?.pages ?? 0);
  /** What will really be sent of a PDF: the range, at most MAX_PAGES pages. */
  const sentFrom = range.from ?? 1;
  const sentTo = Math.min(range.to ?? (chosen?.pages || sentFrom + MAX_PAGES - 1), sentFrom + MAX_PAGES - 1);
  /** The warnings she sees now (not dismissed or snoozed), as their own texts. */
  const warnings = useMemo(() => list.filter((i) => viewOf(i, data.responses, ctx.now).state !== 'hidden').slice(0, 10).map((i) => {
    const p = params(i);
    return `${t(`${I}.rules.${i.key}.title`, p)} — ${t(`${I}.rules.${i.key}.detected`, p)}`;
  }), [list, data.responses, ctx.now, params, t]);

  const open = async (id: string | null) => {
    setErr(null); setConvId(id); setMsgs([]); setAdded(new Set());
    if (!id) return;
    setLoadingMsgs(true);
    try { setMsgs(await loadMessages(id)); } catch { setErr('loadMessages'); } finally { setLoadingMsgs(false); }
  };

  const send = async (message: string, lightIn = false, forceFileIn: string | null = null) => {
    // 14A-2: on the free plan every question is a small one, never with a file
    const light = smallOnly || lightIn;
    const forceFile = smallOnly ? null : forceFileIn;
    const m = message.trim();
    if (!m || busy) return;
    if (m.length > 2000) { setErr('tooLong'); return; }
    if (!smallOnly && !forceFile && fileId && (!chosen || !range.ok)) { setErr('pages'); return; }
    setErr(null); setBusy(true); setStoppedText(null); setPending(m); setLive('');
    const ctrl = new AbortController();
    stopper.current = ctrl;
    let written = '';
    try {
      // 14B: a question sent from a page with its file: the whole file (the server keeps ≤ 30 pages)
      const file = smallOnly ? null : forceFile ? { id: forceFile, from: null, to: null } : chosen ? { id: chosen.f.id, from: range.from, to: chosen.pdf && chosen.pages ? sentTo : range.to } : null;
      const r = await streamChat({ conversationId: convId, message: m, lang: settings.language === 'en' ? 'en' : 'ar', file, warnings, light,
        level: smallOnly ? 'normal' : level, bilingual: !smallOnly && bilingual, notes: smallOnly ? [] : notePages },
        (x) => { written += x; setLive(written); }, ctrl.signal);
      setMsgs((l) => [...l, r.user, r.answer]);
      if (r.truncated) setCut((s) => new Set(s).add(r.answer.id));
      if (r.coins) setDeep((s) => new Set(s).add(r.answer.id));
      setText('');
      if (!r.saved) toast.show(t(`${C}.notSaved`), 'error');
      if (r.conversationId && r.conversationId !== convId) { setConvId(r.conversationId); void readList(); }
      else if (r.conversationId) setConvs((l) => (l ? [...l.filter((c) => c.id === r.conversationId), ...l.filter((c) => c.id !== r.conversationId)] : l));
    } catch (e) {
      const code = e instanceof AiError ? e.code : 'unreachable';
      if (code === 'stopped' && written.trim()) setStoppedText(written); else setErr(code);
    } finally { setBusy(false); setLive(null); setPending(null); stopper.current = null; onUsed(); }
  };
  const stop = () => { stopper.current?.abort(); };
  const log = useRef<HTMLDivElement | null>(null);
  // 13N-C: follow the answer while it is written, unless she scrolled up to read
  useEffect(() => {
    const el = log.current;
    if (el && live !== null && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [live]);
  // 13N-C: a question sent from elsewhere (the quiz: "ask the assistant about this question"; a file: "ask the assistant")
  useEffect(() => {
    if (!ask) return;
    const withFile = ask.fileId && readable.some((x) => x.f.id === ask.fileId) ? ask.fileId : null;
    if (withFile) { setFileId(withFile); setFrom(''); setTo(''); if (!ask.text) setAttachOpen(true); }
    if (ask.text) void send(ask.text, ask.light === true, withFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.key]);
  /** The file this conversation is about (its last attached file and pages), for "make cards / quiz me". */
  const convFile = useMemo(() => {
    const m = [...msgs].reverse().find((x) => x.role === 'user' && x.fileId);
    return m && m.fileId ? { fileId: m.fileId, from: m.fromPage, to: m.toPage } : null;
  }, [msgs]);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.show(t(`${C}.copied`), 'success'); } catch { toast.show(t(`${C}.copyFailed`), 'error'); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(text); };

  const lastAnswer = [...msgs].reverse().find((x) => x.role === 'assistant');

  const remove = async () => {
    if (!deleting) return;
    setDelBusy(true);
    try {
      await deleteConversation(deleting.id);
      toast.show(t(`${C}.deleted`), 'success');
      if (deleting.id === convId) void open(null);
      setConvs((l) => (l ? l.filter((c) => c.id !== deleting.id) : l));
      setDeleting(null);
    } catch { toast.show(t(`${C}.deleteFailed`), 'error'); } finally { setDelBusy(false); }
  };

  const add = async (key: string, a: ChatAction) => {
    const zone = zoneOf(settings.timeZone);
    try {
      await createTask({ courseId: a.courseId && data.courses.some((c) => c.id === a.courseId) ? a.courseId : null, examId: null, title: a.title.trim().slice(0, 200), description: '',
        ...draftDue({ dueDate: a.due ?? '', dueTime: '' }, zone), timeZone: zone, priority: 'medium' });
      setAdded((s) => new Set(s).add(key));
      announceAcademicChange();
      toast.show(t(`${C}.added`), 'success');
    } catch { toast.show(t(`${C}.addFailed`), 'error'); }
  };

  return (
    <div className="as-chat" data-full={full} data-testid="chat-box" role={full ? 'dialog' : undefined} aria-modal={full || undefined} aria-label={full ? t(`${C}.title`) : undefined}>
      {full && <p className="as-chat__fullTitle">{t(`${C}.title`)}</p>}
      <div className="as-chat__bar">
        <Select name="chat-conv" label={t(`${C}.conversations`)} value={convId ?? ''} placeholder={t(`${C}.newConv`)}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => { void open(e.currentTarget.value || null); }}
          options={(convs ?? []).map((c) => ({ value: c.id, label: `${c.title || t(`${C}.untitled`)} · ${formatDate(new Date(c.updatedAt), fmt, 'short')}` }))} />
        <div className="as-chat__barActions">
          <Button size="sm" variant={full ? 'primary' : 'secondary'} aria-pressed={full} onClick={() => setFull((v) => !v)} data-testid="chat-full" title={t(full ? `${C}.fullOff` : `${C}.fullOn`)}>
            <span aria-hidden="true">{full ? '✕' : '⛶'}</span> {t(full ? `${C}.fullOff` : `${C}.fullOn`)}
          </Button>
          {convId && <Button size="sm" icon="plus" onClick={() => { void open(null); }} data-testid="chat-new">{t(`${C}.new`)}</Button>}
          {convId && <Button size="sm" variant="ghost" icon="trash" onClick={() => setDeleting(convs?.find((c) => c.id === convId) ?? { id: convId, title: '', updatedAt: '' })} data-testid="chat-delete">{t(`${C}.delete`)}</Button>}
        </div>
      </div>

      <div className="as-chat__log" role="log" aria-live="polite" aria-busy={loadingMsgs || busy} data-testid="chat-log" ref={log}>
        {loadingMsgs && <p className="st-muted">{t(`${C}.loading`)}</p>}
        {!loadingMsgs && !msgs.length && pending === null && (
          <div className="as-chat__start">
            <p className="as-chat__hello">{t(`${C}.hello`)}</p>
            <p className="st-small st-muted">{t(`${C}.start`)}</p>
            <div className="as-chips">
              {QUICK.map((q) => <button key={q} type="button" className="as-chip" disabled={busy} onClick={() => { void send(t(`${C}.quick.${q}`), true); }} data-testid={`chat-quick-${q}`}>{t(`${C}.quick.${q}`)}</button>)}
              {readable.length > 0 && <button type="button" className="as-chip as-chip--file" onClick={() => { setAttachOpen(true); }} data-testid="chat-quick-file">{t(`${C}.quick.file`)}</button>}
            </div>
            <p className="st-small st-muted">{t(`${C}.kept`, { n: n(200) })}</p>
          </div>
        )}
        {msgs.map((m) => m.role === 'user' ? (
          <div key={m.id} className="as-msg as-msg--user" data-role="user">
            <p className="as-msg__body" dir="auto">{m.body}</p>
            {m.fileId && <p className="as-msg__file">📎 {t(`${C}.attached`, { name: data.files.find((f) => f.id === m.fileId)?.name ?? t(`${C}.aFile`), from: n(m.fromPage ?? 1), to: n(m.toPage ?? m.fromPage ?? 1) })}</p>}
          </div>
        ) : (
          <div key={m.id} className="as-msg as-msg--ai" data-role="assistant" data-testid="chat-answer">
            <Markdown text={cleanStored(m.body)} className="as-msg__body" />
            {cut.has(m.id) && <p className="st-small st-muted" data-testid="chat-cut">{t(`${C}.cut`)}</p>}
            {deep.has(m.id) && <p className="st-small st-muted" data-testid="chat-deep">⚡ {coinPrice ? t(`${C}.deepCost`, { n: n(coinPrice) }) : t(`${C}.deep`)}</p>}
            {m.actions.length > 0 && (
              <div className="as-msg__actions" data-testid="chat-actions">
                <span className="st-small">{t(`${C}.suggested`)}</span>
                <ul>{m.actions.map((a, i) => {
                  const key = `${m.id}-${i}`;
                  const course = a.courseId ? data.courses.find((c) => c.id === a.courseId)?.name : null;
                  return (
                    <li key={key} data-testid="chat-action">
                      <span dir="auto">{a.title}</span>
                      {a.due && <span className="st-small st-muted"> · {t(`${C}.due`, { date: a.due })}</span>}
                      {course && <span className="st-small st-muted"> · {course}</span>}
                      {' '}{added.has(key) ? <Badge tone="success">{t(`${C}.addedBadge`)}</Badge>
                        : <Button size="sm" icon="plus" disabledReason={writeReason} onClick={() => { void add(key, a); }} data-testid="chat-add">{t(`${C}.add`)}</Button>}
                    </li>
                  );
                })}</ul>
              </div>
            )}
            <div className="as-msg__foot">
              {m.sources.length > 0
                ? <details className="as-msg__sources" data-testid="chat-sources" open={m.sources.length <= 3}>
                    <summary className="st-small">{t(`${C}.sources`)} ({n(m.sources.length)})</summary>
                    <ul>{m.sources.map((s, i) => <li key={i}><SourceLink s={s} data={data} /></li>)}</ul>
                  </details>
                : <p className="st-small st-muted" data-testid="chat-no-sources">{t(`${C}.noSources`)}</p>}
              <p className="as-draft-note"><Badge tone="gold">{t(`${C}.generated`)}</Badge> <span className="st-small st-muted">{t(`${C}.mayErr`)}</span></p>
              <Rate feature="chat" target={m.id} initial={ratings.get(m.id) ?? null} />
              <div className="as-msg__tools" role="group" aria-label={t(`${C}.tools`)}>
                <Button size="sm" variant="ghost" icon="layers" onClick={() => { void copy(cleanStored(m.body)); }} data-testid="chat-copy">{t(`${C}.copy`)}</Button>
                <Button size="sm" variant="ghost" icon="spark" disabledReason={busy ? t(`${C}.thinking`) : undefined} onClick={() => { void send(t(`${C}.simplerAsk`)); }} data-testid="chat-simpler">{t(`${C}.simpler`)}</Button>
                {convFile && onMake && <>
                  <Button size="sm" variant="ghost" icon="cards" onClick={() => onMake({ what: 'cards', ...convFile })} data-testid="chat-make-cards">{t(`${C}.makeCards`)}</Button>
                  <Button size="sm" variant="ghost" icon="check" onClick={() => onMake({ what: 'questions', ...convFile })} data-testid="chat-make-quiz">{t(`${C}.makeQuiz`)}</Button>
                </>}
              </div>
            </div>
          </div>
        ))}
        {pending !== null && (
          <div className="as-msg as-msg--user" data-pending="true"><p className="as-msg__body" dir="auto">{pending}</p></div>
        )}
        {busy && live !== null && live.trim() !== '' && (
          <div className="as-msg as-msg--ai" data-live="true" data-testid="chat-live">
            <Markdown text={live} className="as-msg__body" />
            <p className="st-small st-muted as-typing" role="status">{t(`${C}.writing`)}</p>
          </div>
        )}
        {busy && (live === null || live.trim() === '') && <p className="st-muted as-typing as-thinking" role="status" data-testid="chat-thinking"><span className="as-dots" aria-hidden="true"><i /><i /><i /></span> {t(`${C}.thinking`)}</p>}
        {stoppedText && (
          <div className="as-msg as-msg--ai" data-stopped="true" data-testid="chat-stopped">
            <Markdown text={stoppedText} className="as-msg__body" />
            <p className="st-small st-muted">{t(`${C}.stopped`)}</p>
          </div>
        )}
        {!busy && lastAnswer && cut.has(lastAnswer.id) && (
          <div className="as-actions"><Button size="sm" variant="primary" onClick={() => { void send(t(`${C}.continueAsk`)); }} data-testid="chat-continue">{t(`${C}.continue`)}</Button></div>
        )}
        <div ref={end} />
      </div>

      {err && <p className="as-stop" role="alert" data-testid="chat-error" data-code={err}>{t(`${C}.errors.${chatError(err)}`)}</p>}

      <form className="as-composer" onSubmit={submit}>
        {!smallOnly && (
          <div className="as-style" data-testid="chat-style" data-level={level} data-bilingual={bilingual} data-notes={notePages.length}>
            <div className="as-chips" role="radiogroup" aria-label={t(`${C}.level.label`)}>
              {(['simple', 'normal', 'advanced'] as const).map((lv) => (
                <button key={lv} type="button" role="radio" aria-checked={level === lv} className="as-chip as-chip--sm" data-on={level === lv}
                  onClick={() => setLevel(lv)} data-testid={`chat-level-${lv}`}>{t(`${C}.level.${lv}`)}</button>
              ))}
            </div>
            <button type="button" className="as-chip as-chip--sm" aria-pressed={bilingual} data-on={bilingual} onClick={() => setBilingual((b) => !b)}
              title={t(`${C}.bilingualHint`)} data-testid="chat-bilingual">🌐 {t(`${C}.bilingual`)}</button>
            <button type="button" className="as-chip as-chip--sm" aria-expanded={notesOpen} data-on={notePages.length > 0} onClick={() => { void openNotes(); }}
              data-testid="chat-notes">📒 {notePages.length ? t(`${C}.notesN`, { n: n(notePages.length) }) : t(`${C}.notes`)}</button>
            {notesOpen && (
              <div className="as-notes-pick" data-testid="chat-notes-pick">
                {notebook === null ? <p className="st-small st-muted">{t(`${C}.loading`)}</p>
                  : notebook.length === 0 ? <p className="st-small st-muted">{t(`${C}.notesEmpty`)} <a href={appHref('library', 'notebook')}>{t(`${C}.notesOpen`)}</a></p>
                  : <>
                    <p className="st-small st-muted">{t(`${C}.notesHint`, { n: n(5) })}</p>
                    <ul className="as-notes-list">{[...notebook].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 60).map((pg) => {
                      const on = notePages.includes(pg.id);
                      const course = pg.courseId ? data.courses.find((c) => c.id === pg.courseId)?.name : null;
                      return (
                        <li key={pg.id}><label className="as-notes-item">
                          <input type="checkbox" checked={on} disabled={!on && notePages.length >= 5}
                            onChange={(e) => setNotePages((l) => (e.target.checked ? [...l, pg.id] : l.filter((x) => x !== pg.id)))} data-testid="chat-note-page" />
                          <span dir="auto">{pg.title}</span>{course && <span className="st-small st-muted"> · {course}</span>}
                        </label></li>
                      );
                    })}</ul>
                  </>}
              </div>
            )}
          </div>
        )}
        <details className="as-chat__attach" hidden={smallOnly} open={attachOpen} onToggle={(e) => setAttachOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="as-attach-btn">📎 {chosen ? chosen.f.name : t(`${C}.attach`)}</summary>
          <div className="as-attach-panel">
            {readable.length ? <>
              <Select name="chat-file" label={t(`${C}.file`)} placeholder={t(`${C}.noFile`)} value={fileId}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => { setFileId(e.currentTarget.value); setFrom(''); setTo(''); }}
                options={readable.map((x) => ({ value: x.f.id, label: x.image ? `${x.f.name} (${t(`${C}.image`)})` : x.pages ? `${x.f.name} (${t('product.student.assistant.gen.pages', { n: n(x.pages) })})` : x.f.name }))} />
              {chosen && chosen.pdf && chosen.pages > MAX_PAGES && <p className="st-small st-muted">{t(`${C}.pagesMax`, { n: n(MAX_PAGES) })}</p>}
              {chosen && !chosen.image && chosen.pages > 1 && (
                <div className="as-pages">
                  <TextField name="chat-from" inputMode="numeric" dir="ltr" label={t('product.student.assistant.gen.pageFrom')} value={from} placeholder="1" onChange={(e: ChangeEvent<HTMLInputElement>) => setFrom(e.currentTarget.value)} />
                  <TextField name="chat-to" inputMode="numeric" dir="ltr" label={t('product.student.assistant.gen.pageTo')} value={to} placeholder={String(chosen.pages)} onChange={(e: ChangeEvent<HTMLInputElement>) => setTo(e.currentTarget.value)} />
                </div>
              )}
              {chosen && <div className="as-actions"><Button size="sm" variant="ghost" icon="x" onClick={() => { setFileId(''); setFrom(''); setTo(''); }} data-testid="chat-detach">{t(`${C}.detach`)}</Button></div>}
            </> : <p className="st-small">{t(`${C}.noFiles`)}</p>}
          </div>
        </details>
        <div className="as-composer__row">
          <TextArea name="chat-message" label={t(`${C}.message`)} rows={2} maxLength={2000} value={text} dir="auto" placeholder={t(`${C}.placeholder`)}
            className="as-composer__field"
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => { setText(e.currentTarget.value); const el = e.currentTarget; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 240)}px`; }}
            onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
              // 13N-A: Enter sends, Shift+Enter is a new line (not while an input method is composing a word)
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); }
            }} />
          {busy
            ? <Button onClick={stop} icon="pause" data-testid="chat-stop">{t(`${C}.stop`)}</Button>
            : <Button type="submit" variant="primary" icon="arrowNext" disabledReason={text.trim() ? undefined : t(`${C}.typeFirst`)} data-testid="chat-send">{t(`${C}.send`)}</Button>}
        </div>
        <p className="st-small st-muted as-composer__hint" data-testid="chat-sent">{chosen
          ? chosen.image ? t(`${C}.sentImage`, { name: chosen.f.name })
            : chosen.pdf ? t(`${C}.sentPdf`, { name: chosen.f.name, from: n(sentFrom), to: n(chosen.pages ? sentTo : range.to ?? sentFrom) })
            : t(`${C}.sentFile`, { name: chosen.f.name, from: n(range.from ?? 1), to: n(range.to ?? chosen.pages) })
          : t(`${C}.sentRecords`)}{warnings.length ? ` ${t(`${C}.sentWarnings`, { n: n(warnings.length) })}` : ''} · {t(`${C}.enterHint`)}</p>
        {/* 14A-2: say before sending whether this question costs coins (the same rule as the server) */}
        {coinPrice && !smallOnly && text.trim() && (styled || chatTier(text, Boolean(chosen), false) === 'big'
          ? <p className="st-small as-composer__tier" data-tier="big" data-testid="chat-tier"><CoinIcon size="1em" /> {t(`${C}.tierBig`, { n: n(coinPrice) })}</p>
          : <p className="st-small st-muted as-composer__tier" data-tier="small" data-testid="chat-tier">{t(`${C}.tierSmall`)}</p>)}
      </form>

      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title={t(`${C}.deleteTitle`)}
        footer={<>
          <Button onClick={() => setDeleting(null)}>{t(`${C}.cancel`)}</Button>
          <Button variant="danger" loading={delBusy} onClick={() => { void remove(); }} data-testid="chat-delete-confirm">{t(`${C}.delete`)}</Button>
        </>}>
        <p>{t(`${C}.deleteDesc`)}</p>
      </Modal>
    </div>
  );
}

function SourceLink({ s, data }: { s: ChatSource; data: AcademicData }) {
  const { t, fmt } = useApp();
  if (s.kind === 'page') {
    const f = data.files.find((x) => x.id === s.id);
    return <a href={appHref('library', 'file', s.id, String(s.page))} data-kind="page">{t(`${C}.page`, { name: f?.name ?? s.label, n: formatNumber(s.page, fmt) })}</a>;
  }
  const exists = s.kind === 'course' ? data.courses.some((x) => x.id === s.id) : s.kind === 'task' ? data.tasks.some((x) => x.id === s.id)
    : s.kind === 'exam' ? data.exams.some((x) => x.id === s.id) : data.lectures.some((x) => x.id === s.id);
  const label = `${t(`${C}.kinds.${s.kind}`)}: ${s.label || '—'}`;
  if (!exists) return <span data-kind={s.kind}>{label} <span className="st-small st-muted">{t(`${C}.gone`)}</span></span>;
  const route = s.kind === 'course' ? 'courses' : s.kind === 'task' ? 'tasks' : s.kind === 'exam' ? 'exams' : 'lectures';
  return <a href={appHref(route, s.id)} data-kind={s.kind}>{label}</a>;
}
