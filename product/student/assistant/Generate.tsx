import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Select, Segmented, TextArea, TextField, useToast } from '../../../src/components/ui';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import {
  AiError, createCards, createQuestions, deleteSummary, generateDraft, loadAcademic, loadFileTexts, loadSummaries, saveSummary,
  type AcademicData, type AiSummary, type Draft, type DraftCard, type DraftQuestion, type DraftSource, type DraftWhat, type FileTextInfo,
} from '../courses/api';
import { ATTACH_IMAGE_MAX, ATTACH_IMAGES, draftError, pageRange } from './model';
import { Markdown } from './Markdown';
import { FlipCards, Quiz } from './StudyViews';

/**
 * Phase 9C (plan docs/phase9-plan.md §9C; Q-70 a, C-7 a) — make a DRAFT of cards, practice questions
 * or a summary from ONE of her files (the pages she picks; only that file is sent) or one of her
 * lectures (its notes). The draft stays in this page: she edits, unticks, and saves only what she
 * keeps. Saved items carry the "generated" label and their source for good (the database allows no
 * change to them). Shown only when the assistant is ready (AssistantPage). Texts: product.student.assistant.gen.*
 */
const G = 'product.student.assistant.gen';
const COUNTS = [5, 10, 15, 20];

type Src = { kind: 'file'; fileId: string; from: string; to: string } | { kind: 'lecture'; lectureId: string };

/** 13N-C: a draft asked from the conversation ("make cards / quiz me" under an answer about her file). */
export interface GenPreset { key: number; what: DraftWhat; kind?: 'file' | 'lecture'; fileId: string; from: number | null; to: number | null }

export function GenerateCard({ onUsed, preset, onAsk }: { onUsed: () => void; preset?: GenPreset | null; onAsk?: (text: string) => void }) {
  const { t, fmt } = useApp();
  const [data, setData] = useState<AcademicData | null>(null);
  const [texts, setTexts] = useState<FileTextInfo[]>([]);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<'file' | 'lecture'>('file');
  const [fileId, setFileId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [lectureId, setLectureId] = useState('');
  const [what, setWhat] = useState<DraftWhat>('cards');
  const [count, setCount] = useState('10');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ code: string; detail?: Record<string, unknown> } | null>(null);
  const [draft, setDraft] = useState<{ d: Draft; src: Src } | null>(null);
  const [summaries, setSummaries] = useState<AiSummary[] | null>(null);
  const n = (v: number) => formatNumber(v, fmt);
  const read = useCallback(async () => {
    try {
      const [a, x, s] = await Promise.all([loadAcademic(), loadFileTexts(), loadSummaries()]);
      setData(a); setTexts(x); setSummaries(s); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void read(); }, [read]);

  /** 13N-B: PDFs (read as they are, even a scan), files whose text was read, and her pictures. */
  const readable = useMemo(() => {
    if (!data) return [];
    const ok = new Map(texts.filter((x) => x.status === 'ok').map((x) => [x.fileId, x.pageCount]));
    const any = new Map(texts.map((x) => [x.fileId, x.pageCount]));
    return data.files.filter((f) => f.status === 'ready' && (ok.has(f.id) || f.mimeType === 'application/pdf' || (ATTACH_IMAGES.includes(f.mimeType) && f.sizeBytes <= ATTACH_IMAGE_MAX)))
      .map((f) => ({ f, pages: ok.get(f.id) ?? any.get(f.id) ?? 0, image: ATTACH_IMAGES.includes(f.mimeType) }))
      .sort((a, b) => a.f.name.localeCompare(b.f.name));
  }, [data, texts]);
  const lectures = useMemo(() => (data ? data.lectures.filter((l) => l.notes.trim() && !l.cancelledAt) : []), [data]);
  const courseName = (id: string) => data?.courses.find((c) => c.id === id)?.name ?? '';
  const chosen = readable.find((x) => x.f.id === fileId);
  const range = chosen && (chosen.image || chosen.pages === 0) ? { ok: true, from: null, to: null } : pageRange(from, to, chosen?.pages ?? 0);

  // 13N-C: "make cards / quiz me" from the conversation — the same file and pages, made at once
  useEffect(() => {
    if (!preset || !data) return;
    setWhat(preset.what);
    if (preset.kind === 'lecture') {
      // 14B: a lecture's notes (its page's «quiz me» when no file is linked)
      setKind('lecture'); setLectureId(preset.fileId);
      void make(preset.what, { kind: 'lecture', id: preset.fileId }, { kind: 'lecture', lectureId: preset.fileId });
      return;
    }
    setKind('file'); setFileId(preset.fileId);
    setFrom(preset.from ? String(preset.from) : ''); setTo(preset.to ? String(preset.to) : '');
    void make(preset.what, { kind: 'file', id: preset.fileId, from: preset.from, to: preset.to }, { kind: 'file', fileId: preset.fileId, from: preset.from ? String(preset.from) : '', to: preset.to ? String(preset.to) : '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset?.key, Boolean(data)]);

  const make = async (w: DraftWhat, source: DraftSource, src: Src) => {
    setErr(null); setBusy(true); setDraft(null);
    try {
      const d = await generateDraft(w, source, Number(count));
      setDraft({ d, src });
    } catch (e) {
      setErr(e instanceof AiError ? { code: e.code, detail: e.detail } : { code: 'unreachable' });
    } finally {
      setBusy(false);
      onUsed();
    }
  };

  const run = async () => {
    setErr(null);
    let source: DraftSource;
    let src: Src;
    if (kind === 'file') {
      if (!chosen) { setErr({ code: 'pickFile' }); return; }
      if (!range.ok) { setErr({ code: 'pages' }); return; }
      source = { kind: 'file', id: chosen.f.id, from: range.from, to: range.to };
      src = { kind: 'file', fileId: chosen.f.id, from, to };
    } else {
      if (!lectureId) { setErr({ code: 'pickLecture' }); return; }
      source = { kind: 'lecture', id: lectureId };
      src = { kind: 'lecture', lectureId };
    }
    await make(what, source, src);
  };

  if (failed) return <Card title={t(`${G}.title`)} headingLevel={2}><p role="alert">{t(`${G}.loadError`)}</p><Button onClick={() => { void read(); }}>{t(`${G}.retry`)}</Button></Card>;
  if (!data) return <Card title={t(`${G}.title`)} headingLevel={2}><p className="st-muted">{t(`${G}.loading`)}</p></Card>;
  return (
    <>
      <Card title={t(`${G}.title`)} headingLevel={2} data-testid="ai-generate">
        {draft ? (
          <DraftReview data={data} draft={draft.d} src={draft.src} onAsk={onAsk} onDone={(saved) => { setDraft(null); if (saved === 'summary') void loadSummaries().then(setSummaries).catch(() => {}); }} />
        ) : (
          <div className="as-form">
            <p className="st-small">{t(`${G}.desc`)}</p>
            <Segmented legend={t(`${G}.what`)} name="gen-what" value={what} onChange={(v) => setWhat(v as DraftWhat)}
              options={(['cards', 'questions', 'summary'] as const).map((w) => ({ value: w, label: t(`${G}.whats.${w}`) }))} />
            <Segmented legend={t(`${G}.from`)} name="gen-kind" value={kind} onChange={(v) => setKind(v as 'file' | 'lecture')}
              options={[{ value: 'file', label: t(`${G}.kinds.file`) }, { value: 'lecture', label: t(`${G}.kinds.lecture`) }]} />
            {kind === 'file' ? (
              readable.length ? <>
                <Select name="gen-file" label={t(`${G}.file`)} placeholder={t(`${G}.pickFile`)} value={fileId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setFileId(e.currentTarget.value)}
                  options={readable.map((x) => ({ value: x.f.id, label: x.image ? `${x.f.name} (${t('product.student.assistant.chat.image')})` : x.pages ? `${x.f.name} (${t(`${G}.pages`, { n: n(x.pages) })})` : x.f.name }))} />
                {chosen && !chosen.image && chosen.pages > 30 && <p className="st-small st-muted">{t('product.student.assistant.chat.pagesMax', { n: n(30) })}</p>}
                {chosen && !chosen.image && chosen.pages > 1 && (
                  <div className="as-pages">
                    <TextField name="gen-from" inputMode="numeric" dir="ltr" label={t(`${G}.pageFrom`)} value={from} placeholder="1" onChange={(e: ChangeEvent<HTMLInputElement>) => setFrom(e.currentTarget.value)} />
                    <TextField name="gen-to" inputMode="numeric" dir="ltr" label={t(`${G}.pageTo`)} value={to} placeholder={String(chosen.pages)} onChange={(e: ChangeEvent<HTMLInputElement>) => setTo(e.currentTarget.value)} />
                  </div>
                )}
                {chosen && <p className="st-small st-muted" data-testid="gen-sent">{chosen.image ? t(`${G}.sentImage`, { name: chosen.f.name })
                  : t(`${G}.sentFile`, { name: chosen.f.name, from: n(range.from ?? 1), to: n(Math.min(range.to ?? (chosen.pages || 30), (range.from ?? 1) + 29)) })}</p>}
              </> : <p className="st-small" data-testid="gen-no-files">{t(`${G}.noFiles`)} <a href={appHref('library')}>{t(`${G}.toLibrary`)}</a></p>
            ) : (
              lectures.length ? <>
                <Select name="gen-lecture" label={t(`${G}.lecture`)} placeholder={t(`${G}.pickLecture`)} value={lectureId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setLectureId(e.currentTarget.value)}
                  options={lectures.map((l) => ({ value: l.id, label: `${courseName(l.courseId)} — ${l.title}` }))} />
                {lectureId && <p className="st-small st-muted">{t(`${G}.sentLecture`)}</p>}
              </> : <p className="st-small" data-testid="gen-no-lectures">{t(`${G}.noLectures`)}</p>
            )}
            {what !== 'summary' && <Select name="gen-count" label={t(`${G}.count`)} value={count} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCount(e.currentTarget.value)}
              options={COUNTS.map((c) => ({ value: String(c), label: n(c) }))} />}
            {err && <p className="as-stop" role="alert" data-testid="gen-error" data-code={err.code}>{t(`${G}.errors.${draftError(err.code)}`)}</p>}
            <div className="as-actions">
              <Button variant="primary" icon="spark" loading={busy} onClick={() => { void run(); }} data-testid="gen-run">{t(`${G}.run`)}</Button>
            </div>
            <p className="st-small st-muted">{t(`${G}.note`)}</p>
          </div>
        )}
      </Card>
      <Summaries list={summaries} data={data} onDeleted={(id) => setSummaries((l) => (l ?? []).filter((x) => x.id !== id))} />
    </>
  );
}

function SourceLine({ title, from, to }: { title: string; from: number | null; to: number | null }) {
  const { t, fmt } = useApp();
  return <p className="st-small st-muted" data-testid="draft-source">{from ? t(`${G}.sourcePages`, { name: title, from: formatNumber(from, fmt), to: formatNumber(to ?? from, fmt) }) : t(`${G}.sourceLecture`, { name: title })}</p>;
}

function DraftReview({ data, draft, src, onDone, onAsk }: { data: AcademicData; draft: Draft; src: Src; onDone: (saved: DraftWhat | null) => void; onAsk?: (text: string) => void }) {
  const { t, fmt } = useApp();
  const toast = useToast();
  const lecture = src.kind === 'lecture' ? data.lectures.find((l) => l.id === src.lectureId) ?? null : null;
  const fileId = src.kind === 'file' ? src.fileId : null;
  const [cards, setCards] = useState<Array<DraftCard & { keep: boolean }>>(draft.what === 'cards' ? draft.items.map((x) => ({ ...x, keep: true })) : []);
  const [qs, setQs] = useState<Array<DraftQuestion & { keep: boolean }>>(draft.what === 'questions' ? draft.items.map((x) => ({ ...x, keep: true })) : []);
  const [sum, setSum] = useState(draft.what === 'summary' ? draft.summary : { title: '', body: '' });
  const decks = data.decks.filter((d) => !d.archivedAt);
  const [deckId, setDeckId] = useState(decks.length === 1 ? decks[0].id : '');
  const [courseId, setCourseId] = useState(lecture?.courseId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 13N-D: questions open as a quiz; the list to review and save is one tap away. A summary opens as it reads.
  const [mode, setMode] = useState<'quiz' | 'list'>('quiz');
  const [editSum, setEditSum] = useState(false);
  const n = (v: number) => formatNumber(v, fmt);
  const kept = draft.what === 'cards' ? cards.filter((c) => c.keep && c.front.trim() && c.back.trim()) : qs.filter((q) => q.keep && q.prompt.trim());
  const ai = (page: number | null) => ({ origin: 'ai' as const, sourceFileId: fileId, sourcePage: fileId ? page : null });
  const save = async () => {
    setError('');
    if (draft.what === 'cards' && !deckId) { setError(t(`${G}.pickDeck`)); return; }
    if (draft.what === 'summary' && (!sum.title.trim() || !sum.body.trim())) { setError(t(`${G}.summaryEmpty`)); return; }
    if (draft.what !== 'summary' && !kept.length) { setError(t(`${G}.noneKept`)); return; }
    setBusy(true);
    try {
      if (draft.what === 'cards') {
        const k = await createCards(cards.filter((c) => c.keep && c.front.trim() && c.back.trim()).map((c) => ({ deckId, lectureId: lecture?.id ?? null, front: c.front.trim(), back: c.back.trim(), topic: '', ...ai(c.page) })));
        toast.show(t(`${G}.savedCards`, { n: n(k) }), 'success');
      } else if (draft.what === 'questions') {
        const k = await createQuestions(qs.filter((q) => q.keep && q.prompt.trim()).map((q) => ({
          courseId: courseId || null, lectureId: lecture?.id ?? null, kind: q.kind, prompt: q.prompt.trim(), options: q.options, correct: q.correct,
          answer: q.answer.trim(), explanation: q.explanation.trim(), topic: '', ...ai(q.page),
        })));
        toast.show(t(`${G}.savedQuestions`, { n: n(k) }), 'success');
      } else {
        await saveSummary({ fileId, lectureId: lecture?.id ?? null, title: sum.title, body: sum.body, fromPage: draft.from, toPage: draft.to });
        toast.show(t(`${G}.savedSummary`), 'success');
      }
      onDone(draft.what);
    } catch { setError(t(`${G}.saveFailed`)); } finally { setBusy(false); }
  };
  const page = (p: number | null) => (p && fileId ? ` · ${t(`${G}.page`, { n: n(p) })}` : '');
  return (
    <div className="st-stack" data-testid="ai-draft" data-what={draft.what} data-count={draft.what === 'summary' ? 1 : draft.items.length}>
      <p className="as-draft-note" role="status"><Badge tone="gold">{t(`${G}.draftBadge`)}</Badge> {t(`${G}.draftNote`)}</p>
      <SourceLine title={draft.title} from={draft.from} to={draft.to} />
      {draft.what === 'cards' && <>
        {decks.length ? <Select name="draft-deck" label={t(`${G}.deck`)} placeholder={t(`${G}.pickDeckShort`)} value={deckId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setDeckId(e.currentTarget.value)}
          options={decks.map((d) => ({ value: d.id, label: d.name }))} /> : <p className="st-small">{t(`${G}.noDeck`)} <a href={appHref('review')}>{t(`${G}.toReview`)}</a></p>}
        <p className="st-small st-muted">{t('product.student.assistant.study.flipHint')}</p>
        <FlipCards cards={cards} pageLabel={page} onChange={(i, c) => setCards((l) => l.map((x, j) => (j === i ? c : x)))} />
      </>}
      {draft.what === 'questions' && <>
        <Segmented legend={t('product.student.assistant.study.mode')} name="draft-mode" value={mode} onChange={(v) => setMode(v as 'quiz' | 'list')}
          options={[{ value: 'quiz', label: t('product.student.assistant.study.modes.quiz') }, { value: 'list', label: t('product.student.assistant.study.modes.list') }]} />
        {mode === 'quiz' && <Quiz questions={qs.filter((q) => q.keep)} pageLabel={page}
          onAsk={onAsk ? (q) => onAsk(t('product.student.assistant.study.askText', { q: q.prompt })) : undefined} />}
        <Select name="draft-course" label={t(`${G}.course`)} placeholder={t(`${G}.noCourse`)} value={courseId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourseId(e.currentTarget.value)}
          options={data.courses.filter((c) => !c.archivedAt).map((c) => ({ value: c.id, label: c.name }))} />
        <ol className="as-draft" hidden={mode === 'quiz'}>
          {qs.map((q, i) => (
            <li key={i} data-draft-item={i} data-keep={q.keep} data-kind={q.kind}>
              <Checkbox name={`keep-${i}`} label={`${t(`${G}.keep`, { n: n(i + 1) })} · ${t(`${G}.kind.${q.kind}`)}${page(q.page)}`} checked={q.keep} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.checked; setQs((l) => l.map((x, j) => (j === i ? { ...x, keep: v } : x))); }} />
              <TextArea name={`draft-prompt-${i}`} label={t(`${G}.prompt`)} rows={2} maxLength={2000} value={q.prompt} dir="auto" onChange={(e: ChangeEvent<HTMLTextAreaElement>) => { const v = e.currentTarget.value; setQs((l) => l.map((x, j) => (j === i ? { ...x, prompt: v } : x))); }} />
              {q.kind === 'mcq' && <ul className="as-options">{q.options.map((o, k) => <li key={k} data-right={k === q.correct} dir="auto">{k === q.correct ? <strong>{o} ✓</strong> : o}</li>)}</ul>}
              {q.kind === 'true_false' && <p className="st-small">{t(`${G}.rightAnswer`)} <strong>{t(q.correct === 1 ? `${G}.true` : `${G}.false`)}</strong></p>}
              {q.kind === 'short' && <p className="st-small" dir="auto">{t(`${G}.modelAnswer`)} {q.answer}</p>}
              {q.explanation && <p className="st-small st-muted" dir="auto">{q.explanation}</p>}
            </li>
          ))}
        </ol>
      </>}
      {draft.what === 'summary' && !editSum && <>
        <h3 className="as-summary-title" dir="auto">{sum.title}</h3>
        <Markdown text={sum.body} className="as-summary-body" />
        <div className="as-actions"><Button size="sm" variant="ghost" onClick={() => setEditSum(true)} data-testid="summary-edit">{t('product.student.assistant.study.edit')}</Button></div>
      </>}
      {draft.what === 'summary' && editSum && <>
        <TextField name="draft-title" label={t(`${G}.summaryTitle`)} maxLength={200} value={sum.title} dir="auto" onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setSum((s) => ({ ...s, title: v })); }} />
        <TextArea name="draft-body" label={t(`${G}.summaryBody`)} rows={14} maxLength={20000} value={sum.body} dir="auto" onChange={(e: ChangeEvent<HTMLTextAreaElement>) => { const v = e.currentTarget.value; setSum((s) => ({ ...s, body: v })); }} />
      </>}
      {error && <p className="as-stop" role="alert" data-testid="draft-error">{error}</p>}
      <div className="as-actions">
        <Button variant="primary" loading={busy} onClick={() => { void save(); }} data-testid="draft-save">
          {draft.what === 'summary' ? t(`${G}.saveSummary`) : t(`${G}.saveKept`, { n: n(kept.length) })}
        </Button>
        <Button variant="ghost" onClick={() => onDone(null)} data-testid="draft-discard">{t(`${G}.discard`)}</Button>
      </div>
    </div>
  );
}

function Summaries({ list, data, onDeleted }: { list: AiSummary[] | null; data: AcademicData; onDeleted: (id: string) => void }) {
  const { t } = useApp();
  const toast = useToast();
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!list || !list.length) return null;
  const fileName = (id: string | null) => (id ? data.files.find((f) => f.id === id)?.name ?? '' : '');
  const lectureName = (id: string | null) => (id ? data.lectures.find((l) => l.id === id)?.title ?? '' : '');
  const remove = async (id: string) => {
    try { await deleteSummary(id); onDeleted(id); toast.show(t(`${G}.summaryDeleted`), 'success'); } catch { toast.show(t(`${G}.saveFailed`), 'error'); }
    setConfirm(null);
  };
  return (
    <Card title={t(`${G}.summariesTitle`)} headingLevel={2} data-testid="ai-summaries" data-count={list.length}>
      <ul className="as-summaries">
        {list.map((s) => (
          <li key={s.id} data-summary={s.id}>
            <details>
              <summary><bdi>{s.title}</bdi> <Badge tone="gold">{t(`${G}.generated`)}</Badge></summary>
              <p className="st-small st-muted">{fileName(s.fileId) || lectureName(s.lectureId) || t(`${G}.sourceGone`)}</p>
              <Markdown text={s.body} className="as-summary-body" />
            </details>
            {confirm === s.id
              ? <span className="as-actions"><Button size="sm" variant="danger" onClick={() => { void remove(s.id); }} data-testid="summary-delete-confirm">{t(`${G}.confirmDelete`)}</Button><Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>{t(`${G}.cancel`)}</Button></span>
              : <Button size="sm" variant="ghost" icon="trash" onClick={() => setConfirm(s.id)} data-testid="summary-delete">{t(`${G}.delete`)}</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
