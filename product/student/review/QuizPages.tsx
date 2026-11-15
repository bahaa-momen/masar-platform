import { useId, useLayoutEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { useToast, Badge, Button, Card, Checkbox, Modal, RadioGroup, Select, TextArea, TextField } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { AiOrigin } from '../assistant/origin';
import { ConfirmDelete } from '../courses/parts';
import {
  QUESTION_KINDS, answerQuestion, createQuestion, deleteQuestion, finishAttempt, startAttempt, toAcademicError, updateQuestion,
  type AcademicData, type Answer, type AnswerResult, type AttemptScope, type Exam, type Question, type QuestionKind,
} from '../courses/api';
import { useExamName } from '../planning/parts';
import { daysUntil } from '../planning/model';
import { fold } from '../../library/shared';
import { InsightCard } from '../insights/parts';
import { useInsights } from '../insights/InsightsPages';
import { reviewPlanInsight, viewOf } from '../insights/model';
import { R, useLectureOptions } from './parts';
import {
  EMPTY_QUESTION, OPTIONS_MAX, OPTIONS_MIN, OPTION_MAX, QUIZ_SIZES, TEXT_MAX, TOPIC_MAX, WEAK, draftOf, examReview, gradeChoice, inputOf, mistakes,
  pickQuiz, questionErrors, scoreOf, topicKey, topicStats, weakTopics, type QuestionDraft, type QuestionField, type WeakTopic,
} from './practice';

const Q = `${R}.quiz`;

// ------------------------------------------------------------------ starting a quiz

/**
 * The questions of the quiz being taken, kept in memory (not in browser storage) while the
 * student moves to the quiz page. A reload loses the order: the page then offers to end the quiz
 * (what was answered is saved).
 */
let running: { attemptId: string; ids: string[]; back: string } | null = null;

export interface StartOptions { scope: AttemptScope; courseId: string | null; examId: string | null; questions: Question[]; back: string }
export function useStartQuiz() {
  const { t } = useApp();
  const { errorText, writeReason, reload } = useAcademic();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const start = async (o: StartOptions) => {
    if (busy || writeReason) return;
    if (!o.questions.length) { toast.show(t(`${Q}.noQuestions`), 'error'); return; }
    setBusy(true);
    try {
      const a = await startAttempt({ scope: o.scope, courseId: o.courseId, examId: o.examId, questionCount: o.questions.length });
      running = { attemptId: a.id, ids: o.questions.map((q) => q.id), back: o.back };
      // the quiz page reads the attempt from the loaded data
      await reload().catch(() => {});
      window.location.hash = appHref('review', 'quiz', a.id);
    } catch (e) {
      toast.show(errorText(toAcademicError(e).code), 'error');
    } finally { setBusy(false); }
  };
  return { start, busy };
}

const courseName = (data: AcademicData, id: string | null) => (id ? data.courses.find((c) => c.id === id)?.name ?? '' : '');

// ------------------------------------------------------------------ the questions tab

export function QuestionsTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { act, writeReason } = useAcademic();
  const { start, busy } = useStartQuiz();
  const [course, setCourse] = useState('');
  const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<null | 'new' | { edit: Question } | { remove: Question }>(null);
  const [size, setSize] = useState('10');
  const [onlyMistakes, setOnlyMistakes] = useState(false);
  const n = (x: number) => formatNumber(x, fmt);
  const courseFilter = course === '' ? undefined : course === 'none' ? null : course;
  const inCourse = data.questions.filter((x) => courseFilter === undefined || x.courseId === courseFilter);
  const k = fold(q.trim());
  const shown = (k ? inCourse.filter((x) => fold(`${x.prompt}\n${x.topic}\n${x.answer}\n${x.options.join('\n')}`).includes(k)) : inCourse)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const wrong = mistakes(inCourse, data.answers);
  const pool = onlyMistakes ? wrong : inCourse;
  const courses = data.courses.filter((c) => !c.archivedAt || data.questions.some((x) => x.courseId === c.id)).sort((a, b) => a.name.localeCompare(b.name));
  const editing = dialog && typeof dialog === 'object' && 'edit' in dialog ? dialog.edit : undefined;
  const removing = dialog && typeof dialog === 'object' && 'remove' in dialog ? dialog.remove : undefined;
  const go = () => start({
    scope: onlyMistakes ? 'mistakes' : courseFilter ? 'course' : 'all', courseId: courseFilter ?? null, examId: null,
    questions: pickQuiz(data.questions, data.answers, { courseId: courseFilter, mistakesOnly: onlyMistakes, count: Number(size) }), back: appHref('review', 'questions'),
  });
  return (
    <div className="st-stack" data-testid="review-questions">
      <div className="rv-bar">
        <Button variant="primary" icon="plus" disabledReason={writeReason} onClick={() => setDialog('new')} data-testid="question-add">{t(`${Q}.new`)}</Button>
      </div>
      {data.questions.length === 0 ? (
        <EmptyState icon="help" title={t(`${Q}.emptyTitle`)} description={t(`${Q}.emptyDesc`)} />
      ) : <>
        <div className="rv-filters">
          <Select name="q-course" label={t(`${Q}.course`)} value={course} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setCourse(ev.target.value)}
            options={[{ value: '', label: t(`${Q}.allCourses`) }, ...courses.map((c) => ({ value: c.id, label: c.name })), { value: 'none', label: t(`${R}.deck.noCourse`) }]} />
          <TextField name="q-search" type="search" label={t(`${Q}.search`)} value={q} onChange={(ev: ChangeEvent<HTMLInputElement>) => setQ(ev.target.value)} />
        </div>
        <Card title={t(`${Q}.startTitle`)} headingLevel={2}>
          <div className="st-stack" data-testid="quiz-start" data-pool={pool.length} data-mistakes={wrong.length}>
            <div className="rv-filters">
              <Select name="quiz-size" label={t(`${Q}.size`)} value={size} onChange={(ev: ChangeEvent<HTMLSelectElement>) => setSize(ev.target.value)}
                options={QUIZ_SIZES.map((s) => ({ value: String(s), label: t(`${Q}.sizeN`, { n: n(s) }) }))} />
              <div className="lb-check"><Checkbox name="quiz-mistakes" label={t(`${Q}.onlyMistakes`, { n: n(wrong.length) })} checked={onlyMistakes}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => setOnlyMistakes(ev.target.checked)} /></div>
            </div>
            <p className="st-small st-muted">{t(`${Q}.pool`, { n: n(pool.length), take: n(Math.min(pool.length, Number(size))) })}</p>
            <div><Button variant="primary" icon="play" loading={busy} disabledReason={writeReason ?? (pool.length ? undefined : t(`${Q}.noQuestions`))}
              onClick={() => { void go(); }} data-testid="quiz-go">{t(`${Q}.start`)}</Button></div>
          </div>
        </Card>
        <section className="st-stack" aria-labelledby="rv-qlist">
          <h2 id="rv-qlist" className="st-section__title">{t(`${Q}.listTitle`, { n: n(inCourse.length) })}</h2>
          {shown.length === 0 ? <p className="st-muted">{t(`${R}.card.noMatch`)}</p> : (
            <ul className="rv-list" data-testid="question-list">
              {shown.map((x) => (
                <li key={x.id} className="rv-card" data-question={x.id} data-kind={x.kind}>
                  <p className="rv-card__front" dir="auto">{x.prompt}</p>
                  <div className="rv-card__meta">
                    <Badge tone="neutral">{t(`${Q}.kind.${x.kind}`)}</Badge>
                    <AiOrigin item={x} files={data.files} />
                    {x.topic && <Badge tone="gold">{x.topic}</Badge>}
                    {x.courseId && <span className="st-small">{courseName(data, x.courseId)}</span>}
                    {wrong.some((w) => w.id === x.id) && <Badge tone="danger">{t(`${Q}.wasWrong`)}</Badge>}
                  </div>
                  <div className="rv-card__actions">
                    <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setDialog({ edit: x })} data-testid="question-edit">{t(`${R}.edit`)}</Button>
                    <Button size="sm" icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDialog({ remove: x })} data-testid="question-delete">{t(`${R}.delete`)}</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>}
      <QuestionDialog open={dialog === 'new' || Boolean(editing)} onClose={() => setDialog(null)} data={data} question={editing} courseId={courseFilter ?? null} />
      <ConfirmDelete open={Boolean(removing)} onClose={() => setDialog(null)} needsTick={false} title={t(`${Q}.deleteTitle`)} description={t(`${Q}.deleteDesc`)}
        onConfirm={async () => !(removing && await act(() => deleteQuestion(removing.id), t(`${Q}.toast.deleted`)))} />
    </div>
  );
}

// ------------------------------------------------------------------ the question form (Q-50 a)

function QuestionDialog({ open, onClose, data, question, courseId }: { open: boolean; onClose: () => void; data: AcademicData; question?: Question; courseId: string | null }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const formId = useId();
  const listId = useId();
  const [d, setD] = useState<QuestionDraft>(EMPTY_QUESTION);
  const [errors, setErrors] = useState<Partial<Record<QuestionField, string>>>({});
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (open) { setD(question ? draftOf(question) : { ...EMPTY_QUESTION, options: ['', ''], courseId }); setErrors({}); }
  }, [open, question, courseId]);
  const lectures = useLectureOptions(data, d.courseId);
  const topics = useMemo(() => [...new Set([...data.questions.map((x) => x.topic), ...data.cards.map((c) => c.topic)].filter(Boolean))].sort(), [data.questions, data.cards]);
  const set = (p: Partial<QuestionDraft>) => setD((x) => ({ ...x, ...p }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const errs = questionErrors(d);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const input = inputOf(d);
    const code = await act(async () => { if (question) await updateQuestion(question.id, input); else await createQuestion(input); },
      t(question ? `${Q}.toast.saved` : `${Q}.toast.added`));
    setBusy(false);
    if (!code) onClose();
  };
  const err = (k: QuestionField) => (errors[k] ? t(`${R}.v.${errors[k]}`, { min: OPTIONS_MIN, max: OPTIONS_MAX }) : undefined);
  const courses = data.courses.filter((c) => !c.archivedAt || c.id === d.courseId).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Modal open={open} onClose={onClose} title={t(question ? `${Q}.edit` : `${Q}.new`)}
      footer={<>
        <Button onClick={onClose}>{t(`${R}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="question-save">{t(`${R}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="question-form">
        <Select name="question-kind" label={t(`${Q}.kindLabel`)} value={d.kind}
          options={QUESTION_KINDS.map((k) => ({ value: k, label: t(`${Q}.kind.${k}`) }))}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => set({ kind: ev.target.value as QuestionKind, correct: null })} />
        <TextArea name="question-prompt" label={t(`${Q}.prompt`)} required rows={3} maxLength={TEXT_MAX} value={d.prompt} error={err('prompt')}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set({ prompt: ev.target.value })} />
        {d.kind === 'mcq' && (
          <fieldset className="st-stack rv-options" data-testid="question-options">
            <legend className="ui-field__label">{t(`${Q}.options`)}</legend>
            <p className="st-small st-muted">{t(`${Q}.optionsHint`, { min: OPTIONS_MIN, max: OPTIONS_MAX })}</p>
            {d.options.map((o, i) => (
              <div key={i} className="rv-option">
                <input type="radio" id={`${formId}-c${i}`} name="question-correct" className="rv-option__radio" checked={d.correct === i} onChange={() => set({ correct: i })}
                  aria-label={t(`${Q}.markRight`, { n: i + 1 })} />
                <TextField name={`question-option-${i}`} label={t(`${Q}.optionN`, { n: i + 1 })} value={o} maxLength={OPTION_MAX}
                  onChange={(ev: ChangeEvent<HTMLInputElement>) => set({ options: d.options.map((x, j) => (j === i ? ev.target.value : x)) })} />
                {d.options.length > OPTIONS_MIN && <Button size="sm" variant="ghost" icon="x" onClick={() => set({
                  options: d.options.filter((_, j) => j !== i), correct: d.correct === null ? null : d.correct === i ? null : d.correct > i ? d.correct - 1 : d.correct,
                })} aria-label={t(`${Q}.removeOption`, { n: i + 1 })} data-testid="option-remove" />}
              </div>
            ))}
            {d.options.length < OPTIONS_MAX && <div><Button size="sm" icon="plus" onClick={() => set({ options: [...d.options, ''] })} data-testid="option-add">{t(`${Q}.addOption`)}</Button></div>}
            {(errors.options || errors.correct) && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {err('options') ?? err('correct')}</p>}
          </fieldset>
        )}
        {d.kind === 'true_false' && <>
          <RadioGroup name="question-tf" legend={t(`${Q}.rightAnswer`)} value={d.correct === null ? '' : String(d.correct)}
            options={[{ value: '1', label: t(`${Q}.true`) }, { value: '0', label: t(`${Q}.false`) }]} onChange={(v: string) => set({ correct: Number(v) })} />
          {errors.correct && <p className="ui-field__error" role="alert"><Icon name="alert" size={15} /> {err('correct')}</p>}
        </>}
        {d.kind === 'short' && (
          <TextArea name="question-answer" label={t(`${Q}.model`)} hint={t(`${Q}.modelHint`)} required rows={3} maxLength={TEXT_MAX} value={d.answer} error={err('answer')}
            onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set({ answer: ev.target.value })} />
        )}
        <TextArea name="question-explanation" label={t(`${Q}.explanation`)} rows={2} maxLength={TEXT_MAX} value={d.explanation} error={err('explanation')}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set({ explanation: ev.target.value })} />
        <TextField name="question-topic" label={t(`${R}.card.topic`)} hint={t(`${R}.card.topicHint`)} value={d.topic} maxLength={TOPIC_MAX} error={err('topic')} list={listId}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set({ topic: ev.target.value })} />
        <datalist id={listId}>{topics.map((x) => <option key={x} value={x} />)}</datalist>
        <Select name="question-course" label={t(`${Q}.course`)} value={d.courseId ?? ''}
          options={[{ value: '', label: t(`${R}.deck.noCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => set({ courseId: ev.target.value || null, lectureId: null })} />
        {d.courseId && (
          <Select name="question-lecture" label={t(`${R}.card.lecture`)} value={d.lectureId ?? ''}
            options={[{ value: '', label: t(`${R}.card.noLecture`) }, ...lectures]} onChange={(ev: ChangeEvent<HTMLSelectElement>) => set({ lectureId: ev.target.value || null })} />
        )}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ taking a quiz

export function QuizRunner({ data, attemptId }: { data: AcademicData; attemptId: string }) {
  const { t, fmt } = useApp();
  const { today, reload, errorText, writeReason } = useAcademic();
  const toast = useToast();
  const attempt = data.attempts.find((a) => a.id === attemptId);
  const [ids] = useState<string[] | null>(() => (running && running.attemptId === attemptId ? running.ids : null));
  const [back] = useState(() => (running && running.attemptId === attemptId ? running.back : appHref('review', 'questions')));
  const [i, setI] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState(false);
  const [given, setGiven] = useState<Answer | null>(null);
  const [mine, setMine] = useState<Answer[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const n = (x: number) => formatNumber(x, fmt);
  const questions = useMemo(() => (ids ?? []).map((id) => data.questions.find((x) => x.id === id)).filter((x): x is Question => Boolean(x)), [ids, data.questions]);
  const { start, busy: starting } = useStartQuiz();

  if (!attempt) {
    return <><PageHeader title={t(`${Q}.notFound`)} /><EmptyState icon="help" title={t(`${Q}.notFoundDesc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('review', 'questions')}><span className="ui-btn__label">{t(`${Q}.backToQuestions`)}</span></a>} /></>;
  }
  const finish = async () => {
    setBusy(true);
    try { if (!attempt.finishedAt) await finishAttempt(attempt.id); setDone(true); await reload().catch(() => {}); } catch (e) { toast.show(errorText(toAcademicError(e).code), 'error'); } finally { setBusy(false); }
  };
  if (!ids || attempt.finishedAt && !done) {
    // the order was lost (reload / another tab) or the quiz is already over
    const answered = data.answers.filter((a) => a.attemptId === attempt.id);
    return (
      <div className="st-stack" data-testid="quiz-run" data-state="lost">
        <PageHeader title={t(`${Q}.title`)} />
        <EmptyState icon="info" title={t(attempt.finishedAt ? `${Q}.overTitle` : `${Q}.lostTitle`)} description={t(`${Q}.lostDesc`, { n: n(answered.length) })}
          action={attempt.finishedAt ? <a className="ui-btn ui-btn--primary ui-btn-link" href={back}><span className="ui-btn__label">{t(`${Q}.back`)}</span></a>
            : <Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void finish(); }} data-testid="quiz-end-lost">{t(`${Q}.finish`)}</Button>} />
      </div>
    );
  }
  if (done || i >= questions.length) {
    const s = scoreOf(mine);
    const wrongOnes = mine.filter((a) => a.result !== 'correct').map((a) => data.questions.find((x) => x.id === a.questionId)).filter((x): x is Question => Boolean(x));
    if (!done) {
      return (
        <div className="st-stack" data-testid="quiz-run" data-state="end">
          <PageHeader title={t(`${Q}.title`)} />
          <p>{t(`${Q}.allAnswered`)}</p>
          <div><Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void finish(); }} data-testid="quiz-finish">{t(`${Q}.finish`)}</Button></div>
        </div>
      );
    }
    return (
      <div className="st-stack" data-testid="quiz-run" data-state="done" data-correct={s.correct} data-partial={s.partial} data-wrong={s.wrong}>
        <PageHeader title={t(`${Q}.resultTitle`)} />
        <Card title={t(`${Q}.score`, { a: n(s.points), b: n(s.total) })} headingLevel={2}>
          <p>{t(`${Q}.scoreLine`, { c: n(s.correct), p: n(s.partial), w: n(s.wrong) })}</p>
          <p className="st-small st-muted">{t(`${Q}.scoreNote`)}</p>
        </Card>
        {wrongOnes.length > 0 && (
          <section className="st-stack" aria-labelledby="rv-wrong">
            <h2 id="rv-wrong" className="st-section__title">{t(`${Q}.reviewWrong`)}</h2>
            <ul className="rv-list" data-testid="quiz-wrong">
              {wrongOnes.map((x) => <li key={x.id} className="rv-card" data-question={x.id}><p className="rv-card__front" dir="auto">{x.prompt}</p><RightAnswer q={x} /></li>)}
            </ul>
          </section>
        )}
        <div className="rv-bar">
          {wrongOnes.length > 0 && <Button variant="primary" icon="play" loading={starting} disabledReason={writeReason} data-testid="quiz-retry"
            onClick={() => { void start({ scope: 'mistakes', courseId: attempt.courseId, examId: attempt.examId, questions: wrongOnes, back }); }}>{t(`${Q}.retry`, { n: n(wrongOnes.length) })}</Button>}
          <a className="ui-btn ui-btn--secondary ui-btn-link" href={back} data-testid="quiz-back"><span className="ui-btn__label">{t(`${Q}.back`)}</span></a>
        </div>
      </div>
    );
  }

  const q = questions[i];
  const send = async (payload: { chosen: number | null; response: string; result: AnswerResult }) => {
    if (busy || writeReason || given) return;
    setBusy(true);
    try {
      const a = await answerQuestion(attempt.id, q.id, payload, today);
      setGiven(a); setMine((m) => [...m, a]);
    } catch (e) {
      toast.show(errorText(toAcademicError(e).code), 'error');
    } finally { setBusy(false); }
  };
  const next = () => { setI((x) => x + 1); setChosen(null); setTyped(''); setShown(false); setGiven(null); };
  const isLast = i === questions.length - 1;
  return (
    <div className="st-stack" data-testid="quiz-run" data-state={given ? 'feedback' : 'question'} data-question={q.id} data-index={i}>
      <PageHeader title={t(`${Q}.title`)} description={t(`${Q}.progress`, { i: n(i + 1), n: n(questions.length) })}
        actions={<Button loading={busy} disabledReason={writeReason} onClick={() => { void finish(); }} data-testid="quiz-stop">{t(`${Q}.stop`)}</Button>} />
      {writeReason && <p className="pc-banner" role="note">{writeReason}</p>}
      <section className="rv-flash" aria-labelledby="rv-qq">
        <p className="st-small st-muted">{t(`${Q}.kind.${q.kind}`)}{q.topic && <> · {q.topic}</>}{q.courseId && <> · {courseName(data, q.courseId)}</>}</p>
        <h2 id="rv-qq" className="rv-flash__front" dir="auto" data-testid="quiz-prompt">{q.prompt}</h2>
        {q.kind === 'mcq' && (
          <RadioGroup name="quiz-choice" legend={t(`${Q}.choose`)} inline={false} value={chosen === null ? '' : String(chosen)}
            options={q.options.map((o, k) => ({ value: String(k), label: o }))} onChange={(v: string) => { if (!given) setChosen(Number(v)); }} />
        )}
        {q.kind === 'short' && !given && (
          <TextArea name="quiz-typed" label={t(`${Q}.yourAnswer`)} hint={t(`${Q}.yourAnswerHint`)} rows={3} maxLength={TEXT_MAX} value={typed}
            onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setTyped(ev.target.value)} />
        )}
        {q.kind === 'short' && shown && !given && <div className="rv-flash__back" dir="auto" data-testid="quiz-model">{q.answer}</div>}
        {given && <Feedback q={q} a={given} />}
      </section>
      {!given ? (
        <div className="rv-answers">
          {q.kind === 'mcq' && <Button variant="primary" loading={busy} disabledReason={writeReason ?? (chosen === null ? t(`${Q}.chooseFirst`) : undefined)}
            onClick={() => { if (chosen !== null) void send({ chosen, response: '', result: gradeChoice(q, chosen) }); }} data-testid="quiz-check">{t(`${Q}.check`)}</Button>}
          {q.kind === 'true_false' && <>
            <Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void send({ chosen: 1, response: '', result: gradeChoice(q, 1) }); }} data-testid="quiz-true">{t(`${Q}.true`)}</Button>
            <Button variant="primary" loading={busy} disabledReason={writeReason} onClick={() => { void send({ chosen: 0, response: '', result: gradeChoice(q, 0) }); }} data-testid="quiz-false">{t(`${Q}.false`)}</Button>
          </>}
          {q.kind === 'short' && !shown && <Button variant="primary" onClick={() => setShown(true)} data-testid="quiz-show-model">{t(`${Q}.showModel`)}</Button>}
          {q.kind === 'short' && shown && (
            <div className="st-stack">
              <p className="st-small">{t(`${Q}.selfGrade`)}</p>
              <div className="rv-answers" role="group" aria-label={t(`${Q}.selfGrade`)}>
                {(['wrong', 'partial', 'correct'] as AnswerResult[]).map((r) => (
                  <Button key={r} variant={r === 'wrong' ? 'danger' : r === 'correct' ? 'primary' : 'secondary'} loading={busy} disabledReason={writeReason}
                    onClick={() => { void send({ chosen: null, response: typed, result: r }); }} data-testid={`quiz-self-${r}`}>{t(`${Q}.result.${r}`)}</Button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rv-answers"><Button variant="primary" iconEnd={isLast ? undefined : 'arrowNext'} onClick={next} data-testid="quiz-next">{t(isLast ? `${Q}.toResult` : `${Q}.next`)}</Button></div>
      )}
    </div>
  );
}

function RightAnswer({ q }: { q: Question }) {
  const { t } = useApp();
  const right = q.kind === 'mcq' ? q.options[q.correct ?? 0] : q.kind === 'true_false' ? t(q.correct === 1 ? `${Q}.true` : `${Q}.false`) : q.answer;
  return (
    <div className="st-stack rv-right">
      <p className="st-small"><strong>{t(q.kind === 'short' ? `${Q}.modelIs` : `${Q}.rightIs`)}</strong> <span dir="auto">{right}</span></p>
      {q.explanation && <p className="st-small st-muted" dir="auto">{q.explanation}</p>}
    </div>
  );
}

function Feedback({ q, a }: { q: Question; a: Answer }) {
  const { t } = useApp();
  return (
    <div className={`rv-feedback rv-feedback--${a.result}`} role="status" data-testid="quiz-feedback" data-result={a.result}>
      <p className="rv-feedback__title"><Icon name={a.result === 'correct' ? 'check' : 'alert'} size={18} /> {t(`${Q}.result.${a.result}`)}</p>
      <RightAnswer q={q} />
    </div>
  );
}

// ------------------------------------------------------------------ weak topics (Q-51 a)

export function WeakTab({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { writeReason } = useAcademic();
  const { start, busy } = useStartQuiz();
  const weak = weakTopics(data);
  const all = topicStats(data);
  const n = (x: number, d = 0) => formatNumber(x, fmt, d);
  const quizFor = (w: WeakTopic) => data.questions.filter((x) => topicKey(x.courseId, x.topic) === w.key);
  return (
    <div className="st-stack" data-testid="review-weak" data-count={weak.length}>
      <p className="in-note" role="note"><Icon name="info" size={16} /> {t(`${Q}.weak.rule`, { pct: n(WEAK.rate * 100), last: n(WEAK.last), min: n(WEAK.min) })}</p>
      {weak.length === 0 ? <EmptyState icon="check" title={t(`${Q}.weak.noneTitle`)} description={t(all.length ? `${Q}.weak.noneDesc` : `${Q}.weak.noDataDesc`)} /> : (
        <ul className="rv-list">
          {weak.map((w) => {
            const qs = quizFor(w);
            return (
              <li key={w.key} className="rv-row" data-weak={w.topic} data-pct={Math.round(w.rate * 100)} data-n={w.n}>
                <span className="rv-row__name">{w.topic}</span>
                {w.courseId && <a className="st-small" href={appHref('courses', w.courseId, 'review')}>{courseName(data, w.courseId)}</a>}
                <span className="st-small" data-testid="weak-fact">{t(`${Q}.weak.fact`, { e: n(w.errors, Number.isInteger(w.errors) ? 0 : 1), n: n(w.n), pct: n(Math.round(w.rate * 100)) })}</span>
                {qs.length > 0 && <Button size="sm" icon="play" loading={busy} disabledReason={writeReason} data-testid="weak-quiz"
                  onClick={() => { void start({ scope: 'topic', courseId: w.courseId, examId: null, questions: pickQuiz(qs, data.answers, { count: 10 }), back: appHref('review', 'weak') }); }}>
                  {t(`${Q}.weak.quiz`, { n: n(Math.min(10, qs.length)) })}</Button>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="st-small st-muted">{t(`${Q}.weak.note`)}</p>
    </div>
  );
}

// ------------------------------------------------------------------ before an exam (Q-52 a)

export function ExamReview({ data, examId }: { data: AcademicData; examId: string }) {
  const { t, fmt, settings } = useApp();
  const { today, writeReason } = useAcademic();
  const examName = useExamName();
  const { ctx } = useInsights(data);
  const { start, busy } = useStartQuiz();
  const x: Exam | undefined = data.exams.find((k) => k.id === examId);
  if (!x) {
    return <><PageHeader title={t(`${Q}.exam.notFound`)} /><EmptyState icon="flag" title={t(`${Q}.exam.notFoundDesc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('exams')}><span className="ui-btn__label">{t(`${Q}.exam.toExams`)}</span></a>} /></>;
  }
  const n = (v: number, d = 0) => formatNumber(v, fmt, d);
  const r = examReview(data, x, today);
  const d = daysUntil(x.startsAt, today, settings.timeZone);
  const plan = reviewPlanInsight(data, ctx, x);
  const view = plan ? viewOf(plan, data.responses, ctx.now) : null;
  const first = new Set(r.weak.map((w) => w.key));
  const courseQuestions = data.questions.filter((q) => q.courseId === x.courseId);
  return (
    <div className="st-stack" data-testid="exam-review" data-exam={x.id} data-weak={r.weak.length} data-due={r.due}>
      <nav aria-label={t(`${R}.crumbs`)} className="st-small"><a href={appHref('exams', x.id)}>{examName(x, data)}</a></nav>
      <PageHeader title={t(`${Q}.exam.title`, { name: examName(x, data) })}
        description={d >= 0 ? t(`${Q}.exam.days`, { n: n(d) }) : t(`${Q}.exam.past`)} />
      <div className="st-grid">
        <Card title={t(`${Q}.exam.weakTitle`)} headingLevel={2}>
          {r.weak.length === 0 ? <p className="st-small st-muted">{t(`${Q}.exam.noWeak`)}</p> : (
            <ul className="st-plain st-stack" data-testid="exam-weak">
              {r.weak.map((w) => <li key={w.key}><strong>{w.topic}</strong> <span className="st-small st-muted">· {t(`${Q}.weak.fact`, { e: n(w.errors, Number.isInteger(w.errors) ? 0 : 1), n: n(w.n), pct: n(Math.round(w.rate * 100)) })}</span></li>)}
            </ul>
          )}
        </Card>
        <Card title={t(`${Q}.exam.cardsTitle`)} headingLevel={2}>
          <div className="st-stack">
            <p className="st-small">{t(`${Q}.exam.due`, { n: n(r.due) })}</p>
            {r.due > 0 && <div><a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('review', 'session', 'course', x.courseId)} data-testid="exam-cards">
              <span className="ui-btn__label">{t(`${R}.start`)} ({n(r.due)})</span></a></div>}
          </div>
        </Card>
        <Card title={t(`${Q}.exam.quizTitle`)} headingLevel={2}>
          <div className="st-stack">
            <p className="st-small">{t(`${Q}.exam.quizLine`, { n: n(r.questions), m: n(r.mistakes) })}</p>
            {r.questions > 0 && <div><Button variant="primary" icon="play" loading={busy} disabledReason={writeReason} data-testid="exam-quiz"
              onClick={() => { void start({ scope: 'exam', courseId: x.courseId, examId: x.id, questions: pickQuiz(courseQuestions, data.answers, { count: 10, firstTopics: first }), back: appHref('review', 'exam', x.id) }); }}>
              {t(`${Q}.exam.quiz`, { n: n(Math.min(10, r.questions)) })}</Button></div>}
            {r.weak.length > 0 && r.questions > 0 && <p className="st-small st-muted">{t(`${Q}.exam.weakFirst`)}</p>}
          </div>
        </Card>
      </div>
      <section className="st-stack" aria-labelledby="rv-exam-plan">
        <h2 id="rv-exam-plan" className="st-section__title">{t(`${Q}.exam.planTitle`)}</h2>
        {plan ? <InsightCard i={plan} data={data} response={view && view.state === 'answered' ? view.response : undefined} />
          : <p className="st-small st-muted">{t(`${Q}.exam.noPlan`)}</p>}
      </section>
    </div>
  );
}
