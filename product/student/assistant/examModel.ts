import type { ExamAnswer, ExamMark, ExamQ, QuestionInput } from '../courses/api';

/**
 * 14D — the mock exam's pure rules (unit-tested by tests/product/unit-exam.mjs): marking the objective
 * answers, the score, the results by topic (strengths and weaknesses), the time left, and which mistakes
 * go to the question bank (7B) so the weak topics and the review plan see them.
 */

export const WRITTEN = (q: ExamQ): boolean => q.kind === 'short' || q.kind === 'essay' || q.kind === 'problem';

/** An objective answer marked by the rule (mcq: the option; true/false: 1/0); a written one waits for the assistant. */
export function markObjective(q: ExamQ, a: ExamAnswer | undefined): ExamMark | null {
  if (WRITTEN(q)) return null;
  const ok = a?.chosen != null && a.chosen === q.correct;
  return { score: ok ? q.points : 0, verdict: ok ? 'correct' : 'wrong', feedback: '' };
}

/** All the marks: the rule for the objective ones, the assistant's (or nothing yet) for the written ones. */
export function allMarks(qs: ExamQ[], answers: Record<string, ExamAnswer>, written: Record<string, ExamMark>): Record<string, ExamMark> {
  const out: Record<string, ExamMark> = {};
  qs.forEach((q, i) => {
    const k = String(i);
    const m = markObjective(q, answers[k]) ?? written[k];
    if (m) out[k] = m;
  });
  return out;
}

/** The score and the total (marks not given yet count as 0). */
export function examScore(qs: ExamQ[], marks: Record<string, ExamMark>): { score: number; max: number } {
  const max = qs.reduce((s, q) => s + q.points, 0);
  const score = qs.reduce((s, _q, i) => s + (marks[String(i)]?.score ?? 0), 0);
  return { score: Math.round(score * 2) / 2, max };
}

export interface TopicResult { topic: string; got: number; max: number; ratio: number }
/** Results by topic, weakest first (questions without a topic grouped as '' at the end). */
export function byTopic(qs: ExamQ[], marks: Record<string, ExamMark>): TopicResult[] {
  const m = new Map<string, { got: number; max: number }>();
  qs.forEach((q, i) => {
    const k = q.topic.trim();
    const v = m.get(k) ?? { got: 0, max: 0 };
    v.got += marks[String(i)]?.score ?? 0; v.max += q.points;
    m.set(k, v);
  });
  return [...m.entries()].map(([topic, v]) => ({ topic, got: v.got, max: v.max, ratio: v.max ? v.got / v.max : 0 })).sort((a, b) => Number(!a.topic) - Number(!b.topic) || a.ratio - b.ratio || a.topic.localeCompare(b.topic));
}
/** Strong: ≥ 75 %; weak: < 50 %. */
export const strengths = (r: TopicResult[]): TopicResult[] => r.filter((x) => x.topic && x.ratio >= 0.75);
export const weaknesses = (r: TopicResult[]): TopicResult[] => r.filter((x) => x.topic && x.ratio < 0.5);

/** The objective results by topic, sent with the written answers so the advice sees the whole exam. */
export function objectiveTopics(qs: ExamQ[], marks: Record<string, ExamMark>): Array<{ topic: string; right: number; total: number }> {
  const m = new Map<string, { right: number; total: number }>();
  qs.forEach((q, i) => {
    if (WRITTEN(q) || !q.topic.trim()) return;
    const v = m.get(q.topic.trim()) ?? { right: 0, total: 0 };
    v.total += 1; if (marks[String(i)]?.verdict === 'correct') v.right += 1;
    m.set(q.topic.trim(), v);
  });
  return [...m.entries()].map(([topic, v]) => ({ topic, ...v })).slice(0, 40);
}

/** Seconds left of a timed exam (null = no time limit); never below 0. */
export function secondsLeft(startedAt: string | null, minutes: number | null, now: number): number | null {
  if (!minutes || !startedAt) return null;
  return Math.max(0, Math.round((Date.parse(startedAt) + minutes * 60000 - now) / 1000));
}
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * The questions she got wrong (or partly), as question-bank questions (7B shapes): mcq and true/false as
 * they are; short, essay and problem as "short" with the model answer (≤ 2000). Topic ≤ 80.
 */
export function mistakesToBank(qs: ExamQ[], marks: Record<string, ExamMark>, courseId: string | null): QuestionInput[] {
  const out: QuestionInput[] = [];
  qs.forEach((q, i) => {
    const m = marks[String(i)];
    if (!m || m.verdict === 'correct') return;
    const base = { courseId, lectureId: null, prompt: q.prompt.slice(0, 2000), explanation: q.explanation.slice(0, 2000), topic: q.topic.trim().slice(0, 80) };
    if (q.kind === 'mcq' || q.kind === 'true_false') out.push({ ...base, kind: q.kind, options: q.kind === 'mcq' ? q.options : [], correct: q.correct, answer: '' });
    else out.push({ ...base, kind: 'short', options: [], correct: null, answer: q.answer.slice(0, 2000) });
  });
  return out;
}
