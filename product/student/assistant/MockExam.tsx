import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Select, TextArea, TextField, useToast } from '../../../src/components/ui';
import { OutLangNote } from './OutLangNote';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  AiError, createQuestions, deleteMockExam, gradeAnswers, loadMockExams, saveMockExam, streamExam, updateMockExam,
  type AcademicData, type Difficulty, type ExamAnswer, type ExamMark, type ExamQKind, type MockExam,
} from '../courses/api';
import { Markdown } from './Markdown';
import { chatError } from './model';
import { WRITTEN, allMarks, byTopic, clock, examScore, mistakesToBank, objectiveTopics, secondsLeft, strengths, weaknesses } from './examModel';

/**
 * 14D (plan: phase 14; P-4 a) — the advanced mock exam. She picks a course, up to 6 of its lectures (their
 * notes) and up to 3 of its files, a difficulty, the number of questions, the kinds (choice, true/false,
 * short, essay, calculation) and, if she wants, a time limit. The assistant (Sonnet, the coins of
 * cards/questions) writes it; it is saved in her account (her own content); she sits it — with a clock
 * that hands it in when the time is up; the choice questions are marked by the rule, the written ones by
 * the assistant as an ESTIMATE (the coins of a chat); then the report: the score, every question with the
 * right answer and why, the results by topic (strong / weak), advice, and "keep my mistakes in the
 * question bank" (7B: the weak topics and the review plan then see them). Texts: product.student.assistant.exam.*
 */
const E = 'product.student.assistant.exam';
const KINDS: ExamQKind[] = ['mcq', 'true_false', 'short', 'essay', 'problem'];
const DURATIONS = [0, 15, 30, 45, 60, 90, 120];
const MAX_FILES = 3;
const MAX_LECTURES = 6;
const READABLE = (m: string) => m === 'application/pdf' || /^image\/(png|jpeg|webp|gif)$/.test(m) || m.startsWith('text/') || /officedocument|msword|presentation/.test(m);

export function ExamCard({ onUsed, courseId, gradePrice = null }: { onUsed: () => void; courseId?: string | null; gradePrice?: number | null }) {
  const { t } = useApp();
  return (
    <Card title={t(`${E}.title`)} headingLevel={2} data-testid="ai-exam">
      <AcademicProvider>
        <AcademicGate>{(data) => <ExamPanel data={data} onUsed={onUsed} presetCourse={courseId ?? null} gradePrice={gradePrice} />}</AcademicGate>
      </AcademicProvider>
    </Card>
  );
}

type View = { v: 'list' } | { v: 'new' } | { v: 'sit'; id: string } | { v: 'result'; id: string };

function ExamPanel({ data, onUsed, presetCourse, gradePrice }: { data: AcademicData; onUsed: () => void; presetCourse: string | null; gradePrice: number | null }) {
  const { t, fmt } = useApp();
  const toast = useToast();
  const [list, setList] = useState<MockExam[] | null>(null);
  const [view, setView] = useState<View>(presetCourse ? { v: 'new' } : { v: 'list' });
  const [del, setDel] = useState<MockExam | null>(null);
  const read = useCallback(async () => { try { setList(await loadMockExams()); } catch { setList([]); } }, []);
  useEffect(() => { void read(); }, [read]);
  const exam = (id: string) => list?.find((x) => x.id === id) ?? null;
  const patch = (id: string, p: Partial<MockExam>) => setList((l) => l?.map((x) => (x.id === id ? { ...x, ...p } : x)) ?? l);
  const courseName = (id: string | null) => data.courses.find((c) => c.id === id)?.name ?? '';

  if (view.v === 'new') {
    return <NewExam data={data} presetCourse={presetCourse} onCancel={() => setView({ v: 'list' })} onUsed={onUsed}
      onSaved={(x) => { setList((l) => [x, ...(l ?? [])]); setView({ v: 'sit', id: x.id }); }} />;
  }
  const cur = view.v === 'sit' || view.v === 'result' ? exam(view.id) : null;
  if (cur && view.v === 'sit') {
    return <Sit exam={cur} gradePrice={gradePrice} onUsed={onUsed} onBack={() => setView({ v: 'list' })} onPatch={(p) => patch(cur.id, p)} onDone={() => setView({ v: 'result', id: cur.id })} />;
  }
  if (cur && view.v === 'result') return <Result exam={cur} onBack={() => setView({ v: 'list' })} onAgain={() => setView({ v: 'new' })} />;

  return (
    <div className="as-exam" data-testid="exam-list">
      <p className="st-small">{t(`${E}.desc`)}</p>
      <div className="as-actions"><Button variant="primary" onClick={() => setView({ v: 'new' })} data-testid="exam-new">{t(`${E}.new`)}</Button></div>
      {list === null && <p className="st-small st-muted">{t(`${E}.loading`)}</p>}
      {list && !list.length && <p className="st-small st-muted" data-testid="exam-none">{t(`${E}.none`)}</p>}
      {list && list.length > 0 && (
        <ul className="as-exam-list">
          {list.map((x) => (
            <li key={x.id} className="as-exam-item" data-testid="exam-item">
              <div>
                <strong>{x.title}</strong>
                <span className="st-small st-muted"> · {[courseName(x.courseId), t(`${E}.level.${x.difficulty}`), formatDate(new Date(x.createdAt), fmt, 'short')].filter(Boolean).join(' · ')}</span>
                {x.finishedAt && x.maxScore ? <Badge tone={x.score != null && x.score / x.maxScore >= 0.5 ? 'success' : 'warning'}>{`${formatNumber(x.score ?? 0, fmt)} / ${formatNumber(x.maxScore, fmt)}`}</Badge> : <Badge>{t(`${E}.notSat`)}</Badge>}
              </div>
              <div className="as-actions">
                <Button size="sm" onClick={() => setView(x.finishedAt ? { v: 'result', id: x.id } : { v: 'sit', id: x.id })} data-testid="exam-open">{t(x.finishedAt ? `${E}.report` : `${E}.sit`)}</Button>
                <Button size="sm" variant="ghost" onClick={() => setDel(x)} data-testid="exam-delete">{t(`${E}.delete`)}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={del !== null} onClose={() => setDel(null)} title={t(`${E}.deleteTitle`)}
        footer={<><Button onClick={() => setDel(null)}>{t(`${E}.cancel`)}</Button><Button variant="danger" data-testid="exam-delete-ok" onClick={async () => {
          if (!del) return;
          try { await deleteMockExam(del.id); setList((l) => l?.filter((x) => x.id !== del.id) ?? l); toast.show(t(`${E}.deleted`), 'success'); } catch { toast.show(t(`${E}.failed`), 'error'); }
          setDel(null);
        }}>{t(`${E}.delete`)}</Button></>}>
        <p>{t(`${E}.deleteDesc`)}</p>
      </Modal>
    </div>
  );
}

function NewExam({ data, presetCourse, onCancel, onSaved, onUsed }: { data: AcademicData; presetCourse: string | null; onCancel: () => void; onSaved: (x: MockExam) => void; onUsed: () => void }) {
  const { t, settings } = useApp();
  const { writeReason } = useAcademic();
  const courses = useMemo(() => data.courses.filter((c) => !c.archivedAt), [data.courses]);
  const [courseId, setCourseId] = useState(presetCourse && courses.some((c) => c.id === presetCourse) ? presetCourse : courses[0]?.id ?? '');
  const course = courses.find((c) => c.id === courseId);
  const lectures = useMemo(() => data.lectures.filter((l) => l.courseId === courseId && !l.cancelledAt && l.notes.trim()).sort((a, b) => b.startsAt.localeCompare(a.startsAt)), [data.lectures, courseId]);
  const files = useMemo(() => {
    const lids = new Set(data.lectures.filter((l) => l.courseId === courseId).map((l) => l.id));
    const ids = new Set(data.fileLinks.filter((x) => (x.kind === 'course' && x.targetId === courseId) || (x.kind === 'lecture' && lids.has(x.targetId))).map((x) => x.fileId));
    return data.files.filter((f) => ids.has(f.id) && f.status === 'ready' && READABLE(f.mimeType)).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.fileLinks, data.files, data.lectures, courseId]);
  const [pickedL, setPickedL] = useState<Set<string>>(new Set());
  const [pickedF, setPickedF] = useState<Set<string>>(new Set());
  useEffect(() => { setPickedF(new Set(files.slice(0, MAX_FILES).map((f) => f.id))); setPickedL(new Set(lectures.slice(0, files.length ? 0 : MAX_LECTURES).map((l) => l.id))); }, [files, lectures]);
  const [title, setTitle] = useState('');
  const [outLang, setOutLang] = useState<'same' | 'ar' | 'en'>('same');
  const [note, setNote] = useState('');
  useEffect(() => { setTitle(t(`${E}.defaultTitle`, { name: course?.name ?? '' })); }, [course?.name, t]);
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [count, setCount] = useState('10');
  const [kinds, setKinds] = useState<Set<ExamQKind>>(new Set(['mcq', 'true_false', 'short', 'problem']));
  const [duration, setDuration] = useState('30');
  const [busy, setBusy] = useState(false);
  const [written, setWritten] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const stopper = useRef<AbortController | null>(null);
  const toggle = <T,>(set: Set<T>, v: T, max: number, apply: (s: Set<T>) => void) => {
    const n = new Set(set);
    if (n.has(v)) n.delete(v); else if (n.size < max) n.add(v);
    apply(n);
  };
  const n = Number(count);
  const build = async () => {
    if (!pickedF.size && !pickedL.size) { setErr('pickSource'); return; }
    if (!kinds.size) { setErr('pickKind'); return; }
    if (!Number.isInteger(n) || n < 5 || n > 25) { setErr('count'); return; }
    setErr(null); setBusy(true); setWritten(0);
    const ctrl = new AbortController(); stopper.current = ctrl;
    try {
      const r = await streamExam({ title: title.trim() || t(`${E}.defaultTitle`, { name: '' }), lang: settings.language === 'en' ? 'en' : 'ar', outLang, note, difficulty, count: n, kinds: KINDS.filter((k) => kinds.has(k)),
        lectureIds: [...pickedL], files: [...pickedF].map((id) => ({ id, from: null, to: null })) }, setWritten, ctrl.signal);
      const saved = await saveMockExam({ courseId: courseId || null, title: title.trim() || t(`${E}.defaultTitle`, { name: '' }), difficulty, durationMinutes: Number(duration) || null, questions: r.questions, sources: r.sources, model: r.model });
      onSaved(saved);
    } catch (e) { setErr(e instanceof AiError ? e.code : 'failed'); } finally { setBusy(false); stopper.current = null; onUsed(); }
  };
  return (
    <div className="as-exam" data-testid="exam-form">
      <Select label={t(`${E}.course`)} value={courseId} onChange={(e) => setCourseId(e.target.value)} options={courses.map((c) => ({ value: c.id, label: c.name }))} data-testid="exam-course" />
      <TextField label={t(`${E}.titleLabel`)} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} data-testid="exam-title" />
      <fieldset className="as-fieldset">
        <legend>{t(`${E}.sources`, { files: MAX_FILES, lectures: MAX_LECTURES })}</legend>
        {!files.length && !lectures.length && <p className="st-small st-muted" data-testid="exam-nosource">{t(`${E}.noSource`)}</p>}
        {files.map((f) => <Checkbox key={f.id} label={`📄 ${f.name}`} checked={pickedF.has(f.id)} onChange={() => toggle(pickedF, f.id, MAX_FILES, setPickedF)} data-testid="exam-file" />)}
        {lectures.map((l) => <Checkbox key={l.id} label={`📝 ${l.title || l.startsAt.slice(0, 10)}`} checked={pickedL.has(l.id)} onChange={() => toggle(pickedL, l.id, MAX_LECTURES, setPickedL)} data-testid="exam-lecture" />)}
      </fieldset>
      <fieldset className="as-fieldset">
        <legend>{t(`${E}.levelLabel`)}</legend>
        <div className="as-chips" role="radiogroup">
          {(['easy', 'medium', 'hard'] as const).map((d) => (
            <button key={d} type="button" role="radio" aria-checked={difficulty === d} className="as-chip" data-on={difficulty === d} onClick={() => setDifficulty(d)} data-testid={`exam-level-${d}`}>{t(`${E}.level.${d}`)}</button>
          ))}
        </div>
      </fieldset>
      <fieldset className="as-fieldset">
        <legend>{t(`${E}.kindsLabel`)}</legend>
        {KINDS.map((k) => <Checkbox key={k} label={t(`${E}.kind.${k}`)} checked={kinds.has(k)} onChange={() => toggle(kinds, k, KINDS.length, setKinds)} data-testid={`exam-kind-${k}`} />)}
      </fieldset>
      <div className="as-row">
        <TextField label={t(`${E}.count`)} type="number" min={5} max={25} value={count} onChange={(e) => setCount(e.target.value)} data-testid="exam-count" />
        <Select label={t(`${E}.duration`)} value={duration} onChange={(e) => setDuration(e.target.value)} options={DURATIONS.map((m) => ({ value: String(m), label: m ? t(`${E}.minutes`, { n: m }) : t(`${E}.noLimit`) }))} data-testid="exam-duration" />
      </div>
      {/* 14A-4 (item 8): the language of the questions and her note to the assistant */}
      <OutLangNote outLang={outLang} setOutLang={setOutLang} note={note} setNote={setNote} prefix="exam" />
      <p className="st-small st-muted">{t(`${E}.cost`)}</p>
      {busy && <p role="status" className="as-writing" data-testid="exam-writing">{t(`${E}.writing`, { n: written, total: n })}</p>}
      {err && <p className="as-stop" role="alert" data-testid="exam-error" data-code={err}>{['pickSource', 'pickKind', 'count'].includes(err) ? t(`${E}.err.${err}`) : t(`product.student.assistant.chat.errors.${chatError(err)}`)}</p>}
      <div className="as-actions">
        {busy
          ? <Button onClick={() => stopper.current?.abort()} data-testid="exam-stop">{t(`${E}.stop`)}</Button>
          : <Button variant="primary" onClick={() => { void build(); }} disabled={Boolean(writeReason) || !courseId} disabledReason={writeReason} data-testid="exam-build">{t(`${E}.build`)}</Button>}
        <Button variant="ghost" onClick={onCancel} disabled={busy}>{t(`${E}.cancel`)}</Button>
      </div>
    </div>
  );
}

function Sit({ exam, gradePrice, onUsed, onBack, onPatch, onDone }: { exam: MockExam; gradePrice: number | null; onUsed: () => void; onBack: () => void; onPatch: (p: Partial<MockExam>) => void; onDone: () => void }) {
  const { t, settings, fmt } = useApp();
  const toast = useToast();
  const [answers, setAnswers] = useState<Record<string, ExamAnswer>>(exam.answers ?? {});
  const [startedAt, setStartedAt] = useState<string | null>(exam.startedAt);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const handed = useRef(false);
  const left = secondsLeft(startedAt, exam.durationMinutes, now);

  const start = async () => {
    const at = new Date().toISOString();
    try { await updateMockExam(exam.id, { startedAt: at }); setStartedAt(at); onPatch({ startedAt: at }); } catch { toast.show(t(`${E}.failed`), 'error'); }
  };
  // her answers are kept as she goes (a closed tab loses nothing), at most every few seconds
  const saveTimer = useRef<number | null>(null);
  const keep = (next: Record<string, ExamAnswer>) => {
    setAnswers(next);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void updateMockExam(exam.id, { answers: next }).catch(() => {}); }, 1500);
  };
  useEffect(() => {
    if (!startedAt || !exam.durationMinutes) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt, exam.durationMinutes]);

  const handIn = useCallback(async () => {
    if (handed.current) return;
    handed.current = true; setBusy(true); setErr(null); setConfirm(false);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    const qs = exam.questions;
    let marks = allMarks(qs, answers, {});
    let advice = '';
    const written = qs.map((q, i) => ({ q, i })).filter((x) => WRITTEN(x.q));
    try {
      if (written.length) {
        const g = await gradeAnswers({ lang: settings.language === 'en' ? 'en' : 'ar', topics: objectiveTopics(qs, marks),
          items: written.map(({ q, i }) => ({ kind: q.kind as 'short' | 'essay' | 'problem', prompt: q.prompt, answer: q.answer, points: Math.min(10, Math.max(1, Math.round(q.points))), response: answers[String(i)]?.response ?? '' })) });
        const w: Record<string, ExamMark> = {};
        for (const m of g.marks) { const x = written[m.n - 1]; if (x) w[String(x.i)] = { score: m.score, verdict: m.verdict, feedback: m.feedback }; }
        marks = allMarks(qs, answers, w);
        advice = g.advice;
        onUsed();
      }
      const s = examScore(qs, marks);
      const fin = new Date().toISOString();
      const started = startedAt ?? fin;
      await updateMockExam(exam.id, { answers, marks: { items: marks, advice }, score: s.score, maxScore: s.max, startedAt: started, finishedAt: fin });
      onPatch({ answers, marks: { items: marks, advice }, score: s.score, maxScore: s.max, startedAt: started, finishedAt: fin });
      onDone();
    } catch (e) {
      handed.current = false;
      setErr(e instanceof AiError ? e.code : 'failed');
    } finally { setBusy(false); }
  }, [answers, exam, onDone, onPatch, onUsed, settings.language, startedAt]);
  useEffect(() => { if (left === 0 && !handed.current) void handIn(); }, [left, handIn]);

  if (!startedAt) {
    return (
      <div className="as-exam" data-testid="exam-ready">
        <h3>{exam.title}</h3>
        <p>{t(`${E}.ready`, { n: exam.questions.length, points: examScore(exam.questions, {}).max })}</p>
        <p className="st-small st-muted">{exam.durationMinutes ? t(`${E}.timed`, { n: exam.durationMinutes }) : t(`${E}.untimed`)}</p>
        <div className="as-actions"><Button variant="primary" onClick={() => { void start(); }} data-testid="exam-start">{t(`${E}.start`)}</Button><Button variant="ghost" onClick={onBack}>{t(`${E}.back`)}</Button></div>
      </div>
    );
  }
  const done = exam.questions.filter((_q, i) => { const a = answers[String(i)]; return a && (a.chosen != null || a.response.trim()); }).length;
  return (
    <div className="as-exam" data-testid="exam-sit">
      <div className="as-exam-bar" role="status" data-testid="exam-bar">
        <span>{t(`${E}.answered`, { n: done, total: exam.questions.length })}</span>
        {left !== null && <span className="as-exam-clock" data-low={left < 120} data-testid="exam-clock">⏱ {clock(left)}</span>}
      </div>
      <ol className="as-exam-qs">
        {exam.questions.map((q, i) => {
          const k = String(i); const a = answers[k];
          return (
            <li key={k} className="as-exam-q" data-testid="exam-q" data-kind={q.kind}>
              <div className="as-exam-q__head"><Badge>{t(`${E}.kind.${q.kind}`)}</Badge><span className="st-small st-muted">{t(`${E}.points`, { n: q.points })}</span></div>
              <Markdown text={q.prompt} />
              {q.kind === 'mcq' && (
                <div className="as-exam-opts" role="radiogroup">
                  {q.options.map((o, j) => (
                    <label key={j} className="as-exam-opt" data-on={a?.chosen === j}>
                      <input type="radio" name={`q${i}`} checked={a?.chosen === j} onChange={() => keep({ ...answers, [k]: { chosen: j, response: '' } })} data-testid="exam-opt" />
                      <Markdown text={o} className="as-exam-opt__md" />
                    </label>
                  ))}
                </div>
              )}
              {q.kind === 'true_false' && (
                <div className="as-exam-opts" role="radiogroup">
                  {[1, 0].map((v) => (
                    <label key={v} className="as-exam-opt" data-on={a?.chosen === v}>
                      <input type="radio" name={`q${i}`} checked={a?.chosen === v} onChange={() => keep({ ...answers, [k]: { chosen: v, response: '' } })} data-testid="exam-tf" />
                      <span>{t(v ? `${E}.true` : `${E}.false`)}</span>
                    </label>
                  ))}
                </div>
              )}
              {WRITTEN(q) && <TextArea label={t(`${E}.yourAnswer`)} rows={q.kind === 'short' ? 3 : 7} maxLength={6000} value={a?.response ?? ''} onChange={(e) => keep({ ...answers, [k]: { chosen: null, response: e.target.value } })} data-testid="exam-write" />}
            </li>
          );
        })}
      </ol>
      {err && <p className="as-stop" role="alert" data-testid="exam-error" data-code={err}>{t(`product.student.assistant.chat.errors.${chatError(err)}`)} {t(`${E}.tryAgain`)}</p>}
      {busy && <p role="status" className="as-writing" data-testid="exam-marking">{t(`${E}.marking`)}</p>}
      {/* 14A-2: marking the written answers is a paid call — say so before she hands in */}
      {gradePrice && exam.questions.some(WRITTEN) && <p className="st-small as-composer__tier" data-tier="big" data-testid="exam-grade-cost">{t(`${E}.gradeCost`, { n: formatNumber(gradePrice, fmt) })}</p>}
      <div className="as-actions">
        <Button variant="primary" loading={busy} onClick={() => (done < exam.questions.length ? setConfirm(true) : void handIn())} data-testid="exam-handin">{t(`${E}.handIn`)}</Button>
        <Button variant="ghost" onClick={onBack} disabled={busy}>{t(`${E}.later`)}</Button>
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t(`${E}.confirmTitle`)}
        footer={<><Button onClick={() => setConfirm(false)}>{t(`${E}.keepGoing`)}</Button><Button variant="primary" onClick={() => { void handIn(); }} data-testid="exam-handin-ok">{t(`${E}.handIn`)}</Button></>}>
        <p>{t(`${E}.confirmDesc`, { n: exam.questions.length - done })}</p>
      </Modal>
    </div>
  );
}

function Result({ exam, onBack, onAgain }: { exam: MockExam; onBack: () => void; onAgain: () => void }) {
  const { t, fmt } = useApp();
  const toast = useToast();
  const marks = exam.marks.items ?? {};
  const s = exam.maxScore ? { score: exam.score ?? 0, max: exam.maxScore } : examScore(exam.questions, marks);
  const topics = byTopic(exam.questions, marks);
  const good = strengths(topics); const weak = weaknesses(topics);
  const mistakes = mistakesToBank(exam.questions, marks, exam.courseId);
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    setBusy(true);
    try { const n = await createQuestions(mistakes); setKept(true); toast.show(t(`${E}.kept`, { n }), 'success'); } catch { toast.show(t(`${E}.failed`), 'error'); } finally { setBusy(false); }
  };
  const pct = s.max ? Math.round((s.score / s.max) * 100) : 0;
  const written = exam.questions.some(WRITTEN);
  return (
    <div className="as-exam" data-testid="exam-result" data-score={s.score} data-max={s.max}>
      <div className="as-exam-score" data-pass={pct >= 50}>
        <strong>{`${formatNumber(s.score, fmt)} / ${formatNumber(s.max, fmt)}`}</strong>
        <span>{t(`${E}.percent`, { n: pct })}</span>
      </div>
      {written && <p className="st-small st-muted" data-testid="exam-estimate">{t(`${E}.estimate`)}</p>}
      {(good.length > 0 || weak.length > 0) && (
        <div className="as-exam-topics" data-testid="exam-topics">
          {weak.length > 0 && <div><h4>{t(`${E}.weak`)}</h4><ul>{weak.map((x) => <li key={x.topic}>{x.topic} — {Math.round(x.ratio * 100)}%</li>)}</ul></div>}
          {good.length > 0 && <div><h4>{t(`${E}.strong`)}</h4><ul>{good.map((x) => <li key={x.topic}>{x.topic} — {Math.round(x.ratio * 100)}%</li>)}</ul></div>}
        </div>
      )}
      {exam.marks.advice && <div className="as-exam-advice" data-testid="exam-advice"><h4>{t(`${E}.advice`)}</h4><Markdown text={exam.marks.advice} /></div>}
      <div className="as-actions">
        {mistakes.length > 0 && <Button variant="primary" loading={busy} disabled={kept} onClick={() => { void keep(); }} data-testid="exam-keep">{t(kept ? `${E}.keptBtn` : `${E}.keep`, { n: mistakes.length })}</Button>}
        <Button onClick={onAgain}>{t(`${E}.another`)}</Button>
        <Button variant="ghost" onClick={onBack}>{t(`${E}.back`)}</Button>
      </div>
      <ol className="as-exam-qs">
        {exam.questions.map((q, i) => {
          const k = String(i); const a = exam.answers[k]; const m = marks[k];
          const mine = q.kind === 'mcq' ? (a?.chosen != null ? q.options[a.chosen] : '') : q.kind === 'true_false' ? (a?.chosen != null ? t(a.chosen ? `${E}.true` : `${E}.false`) : '') : a?.response ?? '';
          const right = q.kind === 'mcq' ? q.options[q.correct ?? 0] : q.kind === 'true_false' ? t(q.correct ? `${E}.true` : `${E}.false`) : q.answer;
          return (
            <li key={k} className="as-exam-q" data-testid="exam-review" data-verdict={m?.verdict ?? 'none'}>
              <div className="as-exam-q__head">
                <Badge tone={m?.verdict === 'correct' ? 'success' : m?.verdict === 'partial' ? 'warning' : 'danger'}>{t(`${E}.verdict.${m?.verdict ?? 'wrong'}`)}</Badge>
                <span className="st-small st-muted">{`${formatNumber(m?.score ?? 0, fmt)} / ${formatNumber(q.points, fmt)}`}{q.topic ? ` · ${q.topic}` : ''}{q.page ? ` · ${t(`${E}.page`, { n: q.page })}` : ''}</span>
              </div>
              <Markdown text={q.prompt} />
              <p className="st-small"><strong>{t(`${E}.yours`)}</strong> {mine.trim() ? mine : t(`${E}.blank`)}</p>
              <div className="st-small"><strong>{t(`${E}.right`)}</strong><Markdown text={right} /></div>
              {m?.feedback && <div className="st-small as-exam-feedback"><strong>{t(`${E}.feedback`)}</strong><Markdown text={m.feedback} /></div>}
              {q.explanation && <div className="st-small st-muted"><Markdown text={q.explanation} /></div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
