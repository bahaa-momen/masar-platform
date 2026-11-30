import { useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Progress, TextArea } from '../../../src/components/ui';
import { formatNumber, formatPercent } from '../../../src/lib/format';
import type { DraftCard, DraftQuestion } from '../courses/api';
import { Markdown } from './Markdown';
import { quizScore, type QuizAnswer } from './model';

/**
 * 13N-D (plan: the assistant redesign, project docs) — the assistant's cards and questions as she will
 * use them, before she saves them:
 *   FlipCards — real cards that turn over (click, Enter or Space), each with "edit" and "leave out".
 *   Quiz      — one question at a time: she answers, sees at once whether she was right, why, and the
 *               page it comes from; a short answer is compared with the model answer and she marks
 *               herself. A score at the end, "only my mistakes again", and "ask the assistant about this
 *               question" (onAsk). Nothing is saved here: DraftReview saves what she keeps.
 * Texts: product.student.assistant.study.*
 */
const S = 'product.student.assistant.study';
type Kept<T> = T & { keep: boolean };

export function FlipCards({ cards, onChange, pageLabel }: { cards: Array<Kept<DraftCard>>; onChange: (i: number, c: Kept<DraftCard>) => void; pageLabel: (p: number | null) => string }) {
  const { t, fmt } = useApp();
  const [flipped, setFlipped] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<Set<number>>(new Set());
  const toggle = (set: Set<number>, i: number) => { const x = new Set(set); if (x.has(i)) x.delete(i); else x.add(i); return x; };
  return (
    <ol className="as-flips" data-testid="flip-cards">
      {cards.map((c, i) => {
        const back = flipped.has(i);
        return (
          <li key={i} className="as-flip-item" data-draft-item={i} data-keep={c.keep}>
            <button type="button" className="as-flip" data-side={back ? 'back' : 'front'} aria-pressed={back} data-testid={`flip-${i}`}
              aria-label={t(back ? `${S}.showFront` : `${S}.showBack`, { n: formatNumber(i + 1, fmt) })}
              onClick={() => setFlipped((s) => toggle(s, i))}>
              <span className="as-flip__inner">
                <span className="as-flip__face as-flip__face--front" aria-hidden={back}>
                  <span className="as-flip__tag">{t(`${S}.front`)}{pageLabel(c.page)}</span>
                  <Markdown text={c.front} className="as-flip__text" />
                </span>
                <span className="as-flip__face as-flip__face--back" aria-hidden={!back}>
                  <span className="as-flip__tag">{t(`${S}.back`)}</span>
                  <Markdown text={c.back} className="as-flip__text" />
                </span>
              </span>
            </button>
            <div className="as-flip__bar">
              <Button size="sm" variant="ghost" onClick={() => setEditing((s) => toggle(s, i))} data-testid={`draft-edit-${i}`}>{t(editing.has(i) ? `${S}.doneEdit` : `${S}.edit`)}</Button>
              <label className="as-keep">
                <input type="checkbox" name={`keep-${i}`} checked={c.keep} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(i, { ...c, keep: e.currentTarget.checked })} />
                <span>{t(`${S}.keep`)}</span>
              </label>
            </div>
            {editing.has(i) && (
              <div className="as-flip__edit">
                <TextArea name={`draft-front-${i}`} label={t(`${S}.front`)} rows={2} maxLength={2000} value={c.front} dir="auto" onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(i, { ...c, front: e.currentTarget.value })} />
                <TextArea name={`draft-back-${i}`} label={t(`${S}.back`)} rows={3} maxLength={2000} value={c.back} dir="auto" onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(i, { ...c, back: e.currentTarget.value })} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Quiz({ questions, pageLabel, onAsk }: { questions: DraftQuestion[]; pageLabel: (p: number | null) => string; onAsk?: (q: DraftQuestion) => void }) {
  const { t, fmt } = useApp();
  const n = (v: number) => formatNumber(v, fmt);
  const letters = t(`${S}.letters`).split(',');
  const [round, setRound] = useState<number[]>(() => questions.map((_, i) => i));
  const [pos, setPos] = useState(0);
  const [answers, setAnswers] = useState<Record<number, QuizAnswer>>({});
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState(false);
  const qi = round[pos];
  const q = questions[qi];
  const a = qi === undefined ? undefined : answers[qi];
  const done = pos >= round.length;
  const score = useMemo(() => quizScore(round.map((i) => answers[i])), [round, answers]);
  const answer = (v: QuizAnswer) => setAnswers((s) => ({ ...s, [qi]: v }));
  const next = () => { setPos((p) => p + 1); setTyped(''); setShown(false); };
  const again = (onlyWrong: boolean) => {
    const list = onlyWrong ? round.filter((i) => answers[i] && !answers[i].ok) : questions.map((_, i) => i);
    setRound(list.length ? list : questions.map((_, i) => i));
    setAnswers({}); setPos(0); setTyped(''); setShown(false);
  };

  if (!questions.length) return null;
  if (done) {
    const wrong = round.filter((i) => answers[i] && !answers[i].ok).length;
    return (
      <div className="as-quiz as-quiz--done" data-testid="quiz-done" data-ok={score.ok} data-total={score.total}>
        <p className="as-quiz__score">{t(`${S}.score`, { ok: n(score.ok), total: n(score.total) })}</p>
        <Progress value={score.total ? (score.ok / score.total) * 100 : 0} label={t(`${S}.scoreLabel`)} valueText={formatPercent(score.total ? score.ok / score.total : 0, fmt)} tone={score.ok === score.total ? 'brand' : 'gold'} />
        <p className="st-small st-muted">{t(score.ok === score.total ? `${S}.perfect` : `${S}.keepGoing`)}</p>
        <div className="as-actions">
          {wrong > 0 && <Button variant="primary" onClick={() => again(true)} data-testid="quiz-wrong-again">{t(`${S}.wrongAgain`, { n: n(wrong) })}</Button>}
          <Button onClick={() => again(false)} data-testid="quiz-restart">{t(`${S}.restart`)}</Button>
        </div>
      </div>
    );
  }
  const ok = a?.ok;
  return (
    <div className="as-quiz" data-testid="quiz" data-kind={q.kind} data-answered={Boolean(a)}>
      <div className="as-quiz__top">
        <span className="st-small st-muted">{t(`${S}.position`, { n: n(pos + 1), total: n(round.length) })}{pageLabel(q.page)}</span>
        <Badge tone="neutral">{t(`product.student.assistant.gen.kind.${q.kind}`)}</Badge>
      </div>
      <Progress value={(pos / round.length) * 100} label={t(`${S}.progress`)} valueText={`${n(pos)}/${n(round.length)}`} />
      <Markdown text={q.prompt} className="as-quiz__prompt" />
      {q.kind === 'mcq' && (
        <div className="as-quiz__options" role="group" aria-label={t(`${S}.choose`)}>
          {q.options.map((o, k) => {
            const state = !a ? '' : k === q.correct ? 'good' : a.choice === k ? 'wrong' : '';
            return (
              <button key={k} type="button" className="as-quiz__option" data-state={state} disabled={Boolean(a)} data-testid={`quiz-option-${k}`}
                onClick={() => answer({ choice: k, ok: k === q.correct })}>
                <span className="as-quiz__letter" aria-hidden="true">{letters[k] ?? String(k + 1)}</span>
                <Markdown text={o} className="as-quiz__option-text" />
              </button>
            );
          })}
        </div>
      )}
      {q.kind === 'true_false' && (
        <div className="as-quiz__options as-quiz__options--two" role="group" aria-label={t(`${S}.choose`)}>
          {[1, 0].map((v) => {
            const state = !a ? '' : v === q.correct ? 'good' : a.choice === v ? 'wrong' : '';
            return (
              <button key={v} type="button" className="as-quiz__option" data-state={state} disabled={Boolean(a)} data-testid={`quiz-tf-${v}`} onClick={() => answer({ choice: v, ok: v === q.correct })}>
                {t(v === 1 ? 'product.student.assistant.gen.true' : 'product.student.assistant.gen.false')}
              </button>
            );
          })}
        </div>
      )}
      {q.kind === 'short' && (
        <div className="as-quiz__short">
          <TextArea name="quiz-typed" label={t(`${S}.yourAnswer`)} rows={3} dir="auto" value={typed} disabled={shown} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setTyped(e.currentTarget.value)} />
          {!shown && <div className="as-actions"><Button onClick={() => setShown(true)} data-testid="quiz-show">{t(`${S}.showAnswer`)}</Button></div>}
          {shown && (
            <div className="as-quiz__model">
              <p className="st-small"><strong>{t(`${S}.modelAnswer`)}</strong></p>
              <Markdown text={q.answer} />
              {!a && (
                <div className="as-actions">
                  <Button size="sm" variant="primary" onClick={() => answer({ choice: 1, ok: true })} data-testid="quiz-self-right">{t(`${S}.iWasRight`)}</Button>
                  <Button size="sm" onClick={() => answer({ choice: 0, ok: false })} data-testid="quiz-self-wrong">{t(`${S}.iWasWrong`)}</Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {a && (
        <div className="as-quiz__feedback" data-ok={ok} role="status" data-testid="quiz-feedback">
          <p className="as-quiz__verdict">{t(ok ? `${S}.correct` : `${S}.wrong`)}</p>
          {q.explanation && <Markdown text={q.explanation} />}
          <div className="as-actions">
            <Button variant="primary" onClick={next} data-testid="quiz-next">{t(pos + 1 >= round.length ? `${S}.finish` : `${S}.next`)}</Button>
            {onAsk && <Button variant="ghost" onClick={() => onAsk(q)} data-testid="quiz-ask">{t(`${S}.ask`)}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
