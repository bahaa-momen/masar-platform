import type { AcademicData, Answer, AnswerResult, CardReview, Deck, Exam, Flashcard, Question, QuestionInput, QuestionKind } from '../courses/api';
import { addDaysKey, daysBetweenKeys } from '../../../src/lib/tz';
import { fold } from '../../library/shared';
import { activeCards, isDue } from './model';

/**
 * Phase 7B — practice questions, quizzes and weak topics (plan docs/phase7-plan.md; Q-50 … Q-55,
 * all (a)). No React, no network: unit-tested in tests/product/unit-practice.mjs. The database
 * checks the same shapes, and decides the result of multiple-choice and true/false answers.
 */

export const OPTIONS_MIN = 2;
export const OPTIONS_MAX = 6;
export const OPTION_MAX = 300;
export const TEXT_MAX = 2000;
export const TOPIC_MAX = 80;
/** The review records the rules read (missing ones count as none). */
export type ReviewData = Partial<Pick<AcademicData, 'questions' | 'answers' | 'attempts' | 'decks' | 'cards' | 'cardReviews'>>;

export const QUIZ_SIZES = [5, 10, 20] as const;
export const QUIZ_MAX = 100;

/** Q-51 (a): a topic is weak when at least 40% of its last 10 attempts were errors, with 3 attempts at least. */
export const WEAK = { last: 10, min: 3, rate: 0.4 } as const;
/** What counts as an error: a wrong answer 1, a partly right one ½; a card answered "again" 1. */
export const ERROR_WEIGHT = { wrong: 1, partial: 0.5, correct: 0, again: 1, hard: 0, easy: 0 } as const;

// ------------------------------------------------------------------ the question form (Q-50 a)

export interface QuestionDraft {
  kind: QuestionKind; prompt: string; options: string[]; correct: number | null; answer: string; explanation: string; topic: string;
  courseId: string | null; lectureId: string | null;
}
export const EMPTY_QUESTION: QuestionDraft = { kind: 'mcq', prompt: '', options: ['', ''], correct: null, answer: '', explanation: '', topic: '', courseId: null, lectureId: null };
export const draftOf = (q: Question): QuestionDraft => ({
  kind: q.kind, prompt: q.prompt, options: q.kind === 'mcq' ? [...q.options] : ['', ''], correct: q.correct, answer: q.answer,
  explanation: q.explanation, topic: q.topic, courseId: q.courseId, lectureId: q.lectureId,
});
export type QuestionField = 'prompt' | 'options' | 'correct' | 'answer' | 'explanation' | 'topic';
/** Error keys under product.student.review.v, by field. Same rules as the database. */
export function questionErrors(d: QuestionDraft): Partial<Record<QuestionField, string>> {
  const e: Partial<Record<QuestionField, string>> = {};
  if (!d.prompt.trim()) e.prompt = 'required'; else if (d.prompt.length > TEXT_MAX) e.prompt = 'tooLong';
  if (d.explanation.length > TEXT_MAX) e.explanation = 'tooLong';
  if (d.topic.trim().length > TOPIC_MAX) e.topic = 'tooLong';
  if (d.kind === 'mcq') {
    const opts = d.options.map((o) => o.trim());
    if (opts.length < OPTIONS_MIN || opts.length > OPTIONS_MAX || opts.some((o) => !o)) e.options = 'options';
    else if (opts.some((o) => o.length > OPTION_MAX)) e.options = 'tooLong';
    else if (new Set(opts).size !== opts.length) e.options = 'optionsSame';
    if (d.correct === null || d.correct < 0 || d.correct >= opts.length) e.correct = 'correct';
  } else if (d.kind === 'true_false') {
    if (d.correct !== 0 && d.correct !== 1) e.correct = 'correct';
  } else if (!d.answer.trim()) e.answer = 'required';
  else if (d.answer.length > TEXT_MAX) e.answer = 'tooLong';
  return e;
}
/** The row to save: only what the kind uses (the database refuses the rest). */
export function inputOf(d: QuestionDraft): QuestionInput {
  return {
    kind: d.kind, prompt: d.prompt, explanation: d.explanation, topic: d.topic.trim(), courseId: d.courseId, lectureId: d.courseId ? d.lectureId : null,
    options: d.kind === 'mcq' ? d.options.map((o) => o.trim()) : [],
    correct: d.kind === 'short' ? null : d.correct,
    answer: d.kind === 'short' ? d.answer : '',
  };
}

/** The result the database will give (multiple choice, true/false); a short answer is graded by the student. */
export function gradeChoice(q: Pick<Question, 'kind' | 'correct'>, chosen: number): AnswerResult {
  return q.kind !== 'short' && chosen === q.correct ? 'correct' : 'wrong';
}

// ------------------------------------------------------------------ choosing a quiz

const lastAnswerOf = (answers: Answer[]): Map<string, Answer> => {
  const m = new Map<string, Answer>();
  for (const a of answers) { const p = m.get(a.questionId); if (!p || a.answeredAt > p.answeredAt) m.set(a.questionId, a); }
  return m;
};
/** "My mistakes": questions whose LAST answer was wrong or partly right. */
export function mistakes(questions: Question[], answers: Answer[]): Question[] {
  const last = lastAnswerOf(answers);
  return questions.filter((q) => { const a = last.get(q.id); return a !== undefined && a.result !== 'correct'; });
}

export interface QuizPick { courseId?: string | null; lectureId?: string; topic?: string; mistakesOnly?: boolean; count: number; firstTopics?: Set<string> }
/** A topic's key: its course and its folded text (a hamza or teh marbuta spelled differently is the same topic). */
export const topicKey = (courseId: string | null, topic: string): string => `${courseId ?? ''}|${fold(topic.trim())}`;

/**
 * The questions of one quiz, in a random order (`rand` returns [0, 1)): those of the weak topics
 * given in `firstTopics` come first (pre-exam review), then the others.
 */
export function pickQuiz(questions: Question[], answers: Answer[], p: QuizPick, rand: () => number = Math.random): Question[] {
  let list = p.mistakesOnly ? mistakes(questions, answers) : questions;
  if (p.courseId !== undefined) list = list.filter((q) => q.courseId === p.courseId);
  if (p.lectureId) list = list.filter((q) => q.lectureId === p.lectureId);
  if (p.topic) { const k = fold(p.topic.trim()); list = list.filter((q) => fold(q.topic) === k); }
  const shuffled = list.map((q) => ({ q, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.q);
  const first = p.firstTopics;
  const ordered = first ? [...shuffled.filter((q) => first.has(topicKey(q.courseId, q.topic))), ...shuffled.filter((q) => !first.has(topicKey(q.courseId, q.topic)))] : shuffled;
  return ordered.slice(0, Math.max(1, Math.min(QUIZ_MAX, p.count)));
}

export interface QuizScore { total: number; correct: number; partial: number; wrong: number; points: number }
/** A quiz's result: a partly right answer counts half. */
export function scoreOf(answers: Answer[]): QuizScore {
  const correct = answers.filter((a) => a.result === 'correct').length;
  const partial = answers.filter((a) => a.result === 'partial').length;
  return { total: answers.length, correct, partial, wrong: answers.length - correct - partial, points: correct + partial / 2 };
}

// ------------------------------------------------------------------ weak topics (Q-51 a)

export interface WeakTopic { key: string; courseId: string | null; topic: string; n: number; errors: number; rate: number; last: string }
interface Attempt1 { key: string; courseId: string | null; topic: string; at: string; error: number }

/** Every attempt at a topic: question answers and card reviews (cards take their deck's course). */
function topicAttempts(data: ReviewData): Attempt1[] {
  const out: Attempt1[] = [];
  const questions = new Map((data.questions ?? []).map((q) => [q.id, q]));
  for (const a of data.answers ?? []) {
    const q = questions.get(a.questionId);
    if (!q || !q.topic.trim()) continue;
    out.push({ key: topicKey(q.courseId, q.topic), courseId: q.courseId, topic: q.topic, at: a.answeredAt, error: ERROR_WEIGHT[a.result] });
  }
  const decks = new Map((data.decks ?? []).map((d) => [d.id, d]));
  const cards = new Map((data.cards ?? []).map((c) => [c.id, c]));
  for (const r of data.cardReviews ?? []) {
    const c = cards.get(r.cardId);
    if (!c || !c.topic.trim()) continue;
    const courseId = decks.get(c.deckId)?.courseId ?? null;
    out.push({ key: topicKey(courseId, c.topic), courseId, topic: c.topic, at: r.reviewedAt, error: ERROR_WEIGHT[r.rating] });
  }
  return out;
}

/** Each topic with its last 10 attempts (newest first), the errors among them and their share. */
export function topicStats(data: ReviewData): WeakTopic[] {
  const groups = new Map<string, Attempt1[]>();
  for (const a of topicAttempts(data)) groups.set(a.key, [...(groups.get(a.key) ?? []), a]);
  return [...groups.values()].map((list) => {
    const last = [...list].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, WEAK.last);
    const errors = last.reduce((s, a) => s + a.error, 0);
    return { key: last[0].key, courseId: last[0].courseId, topic: last[0].topic, n: last.length, errors, rate: errors / last.length, last: last[0].at };
  });
}
export const isWeak = (t: Pick<WeakTopic, 'n' | 'rate'>): boolean => t.n >= WEAK.min && t.rate >= WEAK.rate;
/** The weak topics (worst first), optionally of one course. */
export function weakTopics(data: ReviewData, courseId?: string | null): WeakTopic[] {
  return topicStats(data).filter(isWeak).filter((t) => courseId === undefined || t.courseId === courseId)
    .sort((a, b) => b.rate - a.rate || b.n - a.n || a.topic.localeCompare(b.topic));
}

// ------------------------------------------------------------------ before an exam (Q-52 a)

/** Cards of a course's active decks that are due today. */
export const dueInCourse = (decks: Deck[], cards: Flashcard[], courseId: string, today: string): number =>
  activeCards(decks, cards, { courseId }).filter((c) => isDue(c, today)).length;

/** What there is to review for an exam's course: its weak topics, its due cards, its questions. */
export function examReview(data: ReviewData, exam: Pick<Exam, 'courseId'>, today: string) {
  return {
    weak: weakTopics(data, exam.courseId),
    due: dueInCourse(data.decks ?? [], data.cards ?? [], exam.courseId, today),
    questions: (data.questions ?? []).filter((q) => q.courseId === exam.courseId).length,
    mistakes: mistakes((data.questions ?? []).filter((q) => q.courseId === exam.courseId), data.answers ?? []).length,
  };
}

/** A suggested review item for the weekly plan (a 4B plan item once confirmed). */
export interface ReviewItem { day: string; courseId: string; lectureId: null; taskId: null; examId: string | null; title: string; plannedMinutes: number }
export const REVIEW_MINUTES = 30;
export const REVIEW_PLAN_DAYS = 5;

/**
 * Q-52 (a): review items from today until the day before the exam (5 days at most): one per weak
 * topic (its name as the item's title), spread one a day; with no weak topic, one 30-minute
 * review of the course a day (3 at most). Nothing is added until she confirms the preview.
 */
export function reviewPlan(weak: Pick<WeakTopic, 'topic'>[], exam: Pick<Exam, 'id' | 'courseId'>, today: string, examDay: string): ReviewItem[] {
  const days = Math.max(1, Math.min(REVIEW_PLAN_DAYS, daysBetweenKeys(today, examDay)));
  const dayList = Array.from({ length: days }, (_, i) => addDaysKey(today, i));
  const item = (day: string, title: string): ReviewItem => ({ day, courseId: exam.courseId, lectureId: null, taskId: null, examId: null, title: title.slice(0, 200), plannedMinutes: REVIEW_MINUTES });
  if (!weak.length) return dayList.slice(0, 3).map((d) => item(d, ''));
  return weak.slice(0, 8).map((w, i) => item(dayList[i % dayList.length], w.topic));
}

// ------------------------------------------------------------------ progress page (§27: revision activity)

export interface ReviewActivity { reviews: number; answers: number; correctShare: number | null; days: number; weak: number; quizzes: number }
/** Revision in a period: card reviews, quiz answers (share right, a partial half), days with either, quizzes finished, weak topics now. */
export function reviewActivity(data: ReviewData, from: string, to: string,
  dayOf: (iso: string) => string, semesterCourseIds: Set<string> | null = null): ReviewActivity {
  const deckCourse = new Map((data.decks ?? []).map((d) => [d.id, d.courseId]));
  const cardCourse = new Map((data.cards ?? []).map((c) => [c.id, deckCourse.get(c.deckId) ?? null]));
  const qCourse = new Map((data.questions ?? []).map((q) => [q.id, q.courseId]));
  const inScope = (courseId: string | null | undefined) => !semesterCourseIds || (courseId !== null && courseId !== undefined && semesterCourseIds.has(courseId));
  const reviews: CardReview[] = (data.cardReviews ?? []).filter((r) => r.reviewedOn >= from && r.reviewedOn <= to && inScope(cardCourse.get(r.cardId)));
  const answers = (data.answers ?? []).filter((a) => a.answeredOn >= from && a.answeredOn <= to && inScope(qCourse.get(a.questionId)));
  const s = scoreOf(answers);
  const days = new Set([...reviews.map((r) => r.reviewedOn), ...answers.map((a) => a.answeredOn)]);
  const quizzes = (data.attempts ?? []).filter((a) => a.finishedAt && dayOf(a.finishedAt) >= from && dayOf(a.finishedAt) <= to && (!semesterCourseIds || inScope(a.courseId))).length;
  const weak = weakTopics(data).filter((w) => !semesterCourseIds || inScope(w.courseId)).length;
  return { reviews: reviews.length, answers: answers.length, correctShare: answers.length ? s.points / answers.length : null, days: days.size, weak, quizzes };
}
