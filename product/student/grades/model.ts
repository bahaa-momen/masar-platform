import type {
  AcademicData, Boundary, Course, CourseResult, GpaTarget, GradeComponent, GradingSystem, GradingSystemInput, Rounding, Semester,
} from '../courses/api';

/**
 * Phase 5A pure rules (no React, no network) — unit-tested by tests/product/unit-grades.mjs.
 * Plan docs/phase5-plan.md §5A (Q-21 … Q-29). Every number here comes from what the student typed;
 * nothing is assumed about her university:
 *   - a percentage is compared with the boundaries after the system's rounding (none by default);
 *   - a course counts in an average with its credit hours, only when it has an official result or
 *     a complete estimate (every component has a mark — received or expected — and weights = 100);
 *   - an estimate is never shown as an official result (the screens label it);
 *   - when a needed value is missing, the rule says what is missing instead of guessing it.
 */

const EPS = 1e-9;
/** Floating noise away (0.1 + 0.2 …) before comparing or rounding. */
const clean = (v: number): number => Math.round(v * 1e6) / 1e6;
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ------------------------------------------------------------------ templates (Q-21 a)

export const TEMPLATES = ['points4', 'percent', 'custom'] as const;
export type TemplateId = (typeof TEMPLATES)[number];

/**
 * Generic starting points the student edits (no university names, no claim that a university
 * uses them). `name` is filled by the screen from the texts.
 */
export function templateSystem(id: TemplateId, name: string): GradingSystemInput {
  const base = { name, rounding: 'none' as Rounding, retake: null, isDefault: false, priorHours: null, priorValue: null };
  if (id === 'percent') return { ...base, kind: 'percent', maxPoints: null, boundaries: [] };
  if (id === 'custom') return { ...base, kind: 'points', maxPoints: 4, boundaries: [{ letter: '', min: 0, points: 0 }] };
  return {
    ...base, kind: 'points', maxPoints: 4, boundaries: [
      { letter: 'A', min: 90, points: 4 }, { letter: 'B', min: 80, points: 3 }, { letter: 'C', min: 70, points: 2 },
      { letter: 'D', min: 60, points: 1 }, { letter: 'F', min: 0, points: 0 },
    ],
  };
}

// ------------------------------------------------------------------ scales and letters

/** The course percentage that is compared with the boundaries (Q-26 a: none by default). */
export function roundFor(p: number, rounding: Rounding): number {
  const v = clean(p);
  if (rounding === 'round') return Math.floor(v + 0.5);
  if (rounding === 'ceil') return Math.ceil(v - EPS);
  return v;
}

export const sortedBoundaries = (sys: Pick<GradingSystem, 'boundaries'>): Boundary[] => [...sys.boundaries].sort((a, b) => b.min - a.min);

/** The boundary a percentage falls in (after rounding), or null when it is below every boundary. */
export function boundaryFor(p: number, sys: Pick<GradingSystem, 'boundaries' | 'rounding'>): Boundary | null {
  const r = roundFor(p, sys.rounding);
  return sortedBoundaries(sys).find((b) => r + EPS >= b.min) ?? null;
}

/** The value of a course percentage in the system's average: its points, or the percentage itself. */
export function valueOfPercent(p: number, sys: GradingSystem): number | null {
  if (sys.kind === 'percent') return clean(roundFor(p, sys.rounding));
  const b = boundaryFor(p, sys);
  return b && b.points !== null ? b.points : null;
}

/** The highest value an average can reach in the system (4 on a 4-point scale, 100 on a percent scale). */
export const scaleMax = (sys: GradingSystem): number => (sys.kind === 'percent' ? 100 : sys.maxPoints ?? 0);

/** Two systems whose averages can be added together (same kind and same maximum). */
export const sameScale = (a: GradingSystem, b: GradingSystem): boolean => a.kind === b.kind && (a.kind === 'percent' || a.maxPoints === b.maxPoints);

/** The system a semester uses (Q-22 a): its own, else the student's default, else none. */
export function systemFor(sem: Pick<Semester, 'gradingSystemId'> | undefined, systems: GradingSystem[]): GradingSystem | null {
  const own = sem?.gradingSystemId ? systems.find((s) => s.id === sem.gradingSystemId) : undefined;
  return own ?? systems.find((s) => s.isDefault) ?? null;
}
export const defaultSystem = (systems: GradingSystem[]): GradingSystem | null => systems.find((s) => s.isDefault) ?? null;

// ------------------------------------------------------------------ one course (components)

export interface CourseCalc {
  /** sum of the weights the student defined */
  totalWeight: number;
  /** weights with a mark received (not expected) */
  doneWeight: number;
  /** weights with a mark, received or expected */
  knownWeight: number;
  /** weighted points out of 100 from received marks only / from received + expected marks */
  earnedActual: number;
  earnedKnown: number;
  /** received marks as a percentage of their own weight (null before any mark) */
  currentPercent: number | null;
  /** 100 − weights with a received mark */
  remainingWeight: number;
  /** weights add up to 100 and every component has a mark */
  complete: boolean;
  /** the estimated course percentage when complete, else null */
  expectedPercent: number | null;
  usesExpected: boolean;
  /** components still without a mark */
  missing: GradeComponent[];
}

export const componentsOf = (all: GradeComponent[], courseId: string): GradeComponent[] =>
  all.filter((c) => c.courseId === courseId).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));

const part = (c: GradeComponent): number => (c.score === null ? 0 : (c.score / c.maxScore) * c.weight);

export function courseCalc(components: GradeComponent[]): CourseCalc {
  const totalWeight = clean(components.reduce((s, c) => s + c.weight, 0));
  const actual = components.filter((c) => c.score !== null && !c.expected);
  const known = components.filter((c) => c.score !== null);
  const doneWeight = clean(actual.reduce((s, c) => s + c.weight, 0));
  const knownWeight = clean(known.reduce((s, c) => s + c.weight, 0));
  const earnedActual = clean(actual.reduce((s, c) => s + part(c), 0));
  const earnedKnown = clean(known.reduce((s, c) => s + part(c), 0));
  const complete = components.length > 0 && Math.abs(totalWeight - 100) < 1e-6 && Math.abs(knownWeight - 100) < 1e-6;
  return {
    totalWeight, doneWeight, knownWeight, earnedActual, earnedKnown,
    currentPercent: doneWeight > 0 ? clean((earnedActual / doneWeight) * 100) : null,
    remainingWeight: clean(100 - doneWeight),
    complete, expectedPercent: complete ? earnedKnown : null,
    usesExpected: known.some((c) => c.expected),
    missing: components.filter((c) => c.score === null),
  };
}

// ------------------------------------------------------------------ one course (result for the average)

export type Outcome =
  | { kind: 'official' | 'estimate'; percent: number | null; letter: string | null; value: number; usesExpected: boolean }
  | { kind: 'notCounted'; reason: 'withdrawn' | 'excluded' | 'passFail'; pass: boolean | null }
  | { kind: 'missing'; reason: 'noSystem' | 'noComponents' | 'incomplete' | 'unknownLetter' | 'belowScale' };

export const resultOf = (results: CourseResult[], courseId: string): CourseResult | undefined => results.find((r) => r.courseId === courseId);

/** What a course brings to an average (Q-24 a: the official result replaces the estimate). */
export function courseOutcome(course: Pick<Course, 'id' | 'status'>, result: CourseResult | undefined, components: GradeComponent[], sys: GradingSystem | null): Outcome {
  const mode = result?.mode ?? 'graded';
  if (course.status === 'withdrawn') return { kind: 'notCounted', reason: 'withdrawn', pass: null };
  if (mode === 'excluded') return { kind: 'notCounted', reason: 'excluded', pass: null };
  if (mode === 'pass_fail') return { kind: 'notCounted', reason: 'passFail', pass: result?.officialPass ?? null };
  if (!sys) return { kind: 'missing', reason: 'noSystem' };
  if (result && (result.officialPercent !== null || result.officialPoints !== null || result.officialLetter)) {
    const p = result.officialPercent;
    if (sys.kind === 'points') {
      if (result.officialPoints !== null) {
        return { kind: 'official', percent: p, letter: result.officialLetter ?? (p !== null ? boundaryFor(p, sys)?.letter ?? null : null), value: result.officialPoints, usesExpected: false };
      }
      if (p !== null) {
        const b = boundaryFor(p, sys);
        if (!b || b.points === null) return { kind: 'missing', reason: 'belowScale' };
        return { kind: 'official', percent: p, letter: result.officialLetter ?? b.letter, value: b.points, usesExpected: false };
      }
      const b = sys.boundaries.find((x) => x.letter.toLowerCase() === (result.officialLetter ?? '').toLowerCase());
      if (!b || b.points === null) return { kind: 'missing', reason: 'unknownLetter' };
      return { kind: 'official', percent: null, letter: b.letter, value: b.points, usesExpected: false };
    }
    if (p === null) return { kind: 'missing', reason: 'unknownLetter' };
    return { kind: 'official', percent: p, letter: result.officialLetter ?? boundaryFor(p, sys)?.letter ?? null, value: clean(roundFor(p, sys.rounding)), usesExpected: false };
  }
  if (!components.length) return { kind: 'missing', reason: 'noComponents' };
  const c = courseCalc(components);
  if (!c.complete || c.expectedPercent === null) return { kind: 'missing', reason: 'incomplete' };
  const value = valueOfPercent(c.expectedPercent, sys);
  if (value === null) return { kind: 'missing', reason: 'belowScale' };
  return { kind: 'estimate', percent: c.expectedPercent, letter: boundaryFor(c.expectedPercent, sys)?.letter ?? null, value, usesExpected: c.usesExpected };
}

// ------------------------------------------------------------------ averages

export interface CourseLine { course: Course; outcome: Outcome; credits: number }
export interface Average {
  /** null when no course with credits counts yet */
  value: number | null;
  /** credit hours that count */
  credits: number;
  counted: CourseLine[];
  /** courses that should count but have no result yet (what is missing is in their outcome) */
  missing: CourseLine[];
  notCounted: CourseLine[];
  /** at least one counted course is an estimate (the average is an estimate) */
  estimated: boolean;
}

/** Credit-weighted average of the counted courses (zero-credit courses count with weight 0). */
export function average(lines: CourseLine[]): Average {
  const counted = lines.filter((l) => l.outcome.kind === 'official' || l.outcome.kind === 'estimate');
  const credits = clean(counted.reduce((s, l) => s + l.credits, 0));
  const sum = counted.reduce((s, l) => s + (l.outcome.kind === 'official' || l.outcome.kind === 'estimate' ? l.outcome.value * l.credits : 0), 0);
  return {
    value: credits > 0 ? clean(sum / credits) : null, credits, counted,
    missing: lines.filter((l) => l.outcome.kind === 'missing'),
    notCounted: lines.filter((l) => l.outcome.kind === 'notCounted'),
    estimated: counted.some((l) => l.outcome.kind === 'estimate'),
  };
}

/** The courses of a semester (archived ones too: they still count) with what each brings. */
export function semesterLines(data: Pick<AcademicData, 'courses' | 'results' | 'components'>, semesterId: string, sys: GradingSystem | null, override?: Record<string, number>): CourseLine[] {
  return data.courses.filter((c) => c.semesterId === semesterId).sort((a, b) => a.name.localeCompare(b.name)).map((course) => {
    let outcome = courseOutcome(course, resultOf(data.results, course.id), componentsOf(data.components, course.id), sys);
    const o = override?.[course.id];
    if (o !== undefined && sys && (outcome.kind === 'missing' || outcome.kind === 'official' || outcome.kind === 'estimate')) {
      const value = valueOfPercent(o, sys);
      outcome = value === null ? { kind: 'missing', reason: 'belowScale' } : { kind: 'estimate', percent: o, letter: boundaryFor(o, sys)?.letter ?? null, value, usesExpected: true };
    }
    return { course, outcome, credits: course.credits };
  });
}

export interface Cumulative {
  status: 'ok' | 'noDefault' | 'needsRetakeRule';
  value: number | null;
  credits: number;
  prior: { hours: number; value: number } | null;
  /** semesters that use another scale (not added to this average) */
  otherScale: Semester[];
  estimated: boolean;
  /** earlier attempts left out because they were repeated (retake = replace) */
  replaced: Course[];
  /** courses of the counted semesters that should count but have no result yet */
  missing: CourseLine[];
}

/**
 * Cumulative average (Q-25 a) in the scale of the default system: the previous record typed by the
 * student + every semester whose system has the same scale. A repeated course: the student's rule
 * in the default system decides (replace = only the later attempt counts; all = both count); with
 * no rule chosen yet and a repeat present, nothing is computed — the screen asks for the rule.
 */
export function cumulative(data: Pick<AcademicData, 'semesters' | 'courses' | 'results' | 'components' | 'systems'>, override?: { semesterId: string; scores: Record<string, number> }): Cumulative {
  const def = defaultSystem(data.systems);
  const empty: Cumulative = { status: 'noDefault', value: null, credits: 0, prior: null, otherScale: [], estimated: false, replaced: [], missing: [] };
  if (!def) return empty;
  const prior = def.priorHours !== null && def.priorValue !== null ? { hours: def.priorHours, value: def.priorValue } : null;
  const lines: CourseLine[] = [];
  const otherScale: Semester[] = [];
  for (const s of data.semesters) {
    const sys = systemFor(s, data.systems);
    if (!sys || !sameScale(sys, def)) { if (data.courses.some((c) => c.semesterId === s.id)) otherScale.push(s); continue; }
    lines.push(...semesterLines(data, s.id, sys, override?.semesterId === s.id ? override.scores : undefined));
  }
  const repeats = data.results.filter((r) => r.retakeOf && lines.some((l) => l.course.id === r.courseId) && lines.some((l) => l.course.id === r.retakeOf));
  if (repeats.length && !def.retake) return { ...empty, status: 'needsRetakeRule', prior, otherScale };
  const dropIds = new Set(def.retake === 'replace' ? repeats.map((r) => r.retakeOf as string) : []);
  const kept = lines.filter((l) => !dropIds.has(l.course.id));
  const avg = average(kept);
  const priorSum = prior ? prior.value * prior.hours : 0;
  const credits = clean(avg.credits + (prior?.hours ?? 0));
  const value = credits > 0 ? clean(((avg.value ?? 0) * avg.credits + priorSum) / credits) : null;
  return {
    status: 'ok', value, credits, prior, otherScale, estimated: avg.estimated,
    replaced: lines.filter((l) => dropIds.has(l.course.id)).map((l) => l.course), missing: avg.missing,
  };
}

// ------------------------------------------------------------------ the final exam (Q-29 a)

export type FinalNeed =
  | { status: 'noFinal' | 'finalDone' | 'weights' }
  | { status: 'needOthers'; missing: GradeComponent[] }
  | { status: 'ok'; final: GradeComponent; needed: number; neededScore: number; state: 'impossible' | 'guaranteed' | 'possible'; threshold: number };

/**
 * What the student needs in the final to reach a course percentage `target` (after the system's
 * rounding). Every other component must have a mark (received, expected, or one the student fills
 * in on the screen: `fills`) — a missing one is asked for, never assumed. Weights must add up to 100.
 */
export function finalNeed(components: GradeComponent[], target: number, rounding: Rounding, fills: Record<string, number> = {}): FinalNeed {
  const final = components.find((c) => c.isFinal);
  if (!final) return { status: 'noFinal' };
  if (final.score !== null && !final.expected) return { status: 'finalDone' };
  if (Math.abs(components.reduce((s, c) => s + c.weight, 0) - 100) > 1e-6) return { status: 'weights' };
  const others = components.filter((c) => c.id !== final.id);
  const missing = others.filter((c) => c.score === null && fills[c.id] === undefined);
  if (missing.length) return { status: 'needOthers', missing };
  const earned = others.reduce((s, c) => s + (c.score !== null ? (c.score / c.maxScore) * c.weight : (fills[c.id] / 100) * c.weight), 0);
  // the lowest raw percentage that the rounding turns into the target
  const threshold = rounding === 'round' ? target - 0.5 : rounding === 'ceil' ? target - 1 + 0.01 : target;
  const needed = clean(((threshold - earned) / final.weight) * 100);
  const state = needed > 100 + 1e-6 ? 'impossible' : needed <= 0 ? 'guaranteed' : 'possible';
  return { status: 'ok', final, needed, neededScore: clean((Math.max(0, needed) / 100) * final.maxScore), state, threshold };
}

/** The course percentage a letter or a points value needs (its boundary's minimum); null when none. */
export function percentForLetter(letter: string, sys: GradingSystem): number | null {
  const b = sys.boundaries.find((x) => x.letter.toLowerCase() === letter.trim().toLowerCase());
  return b ? b.min : null;
}

// ------------------------------------------------------------------ targets (Q-27 a)

export type TargetNeed =
  | { status: 'noRemaining'; reached: boolean; current: number | null }
  | { status: 'impossible' | 'guaranteed' | 'possible'; needed: number; remainingCredits: number };

/**
 * The average the remaining credit hours need for the target. Known = courses with an OFFICIAL
 * result (and, for the cumulative target, the previous record); remaining = courses that will count
 * but have no official result yet. Estimates are not treated as known (they may change).
 */
export function targetNeed(target: number, known: { sum: number; credits: number }, remainingCredits: number, max: number): TargetNeed {
  if (remainingCredits <= 0) {
    const current = known.credits > 0 ? clean(known.sum / known.credits) : null;
    return { status: 'noRemaining', reached: current !== null && current + EPS >= target, current };
  }
  const needed = clean((target * (known.credits + remainingCredits) - known.sum) / remainingCredits);
  return { status: needed > max + EPS ? 'impossible' : needed <= 0 ? 'guaranteed' : 'possible', needed, remainingCredits };
}

const isOfficial = (l: CourseLine): boolean => l.outcome.kind === 'official';
const willCount = (l: CourseLine): boolean => l.outcome.kind !== 'notCounted' && l.credits > 0;

/** Known (official) and remaining credit hours of a semester. */
export function semesterTargetParts(lines: CourseLine[]): { known: { sum: number; credits: number }; remaining: number } {
  const off = lines.filter((l) => isOfficial(l) && l.credits > 0);
  return {
    known: { sum: off.reduce((s, l) => s + (l.outcome.kind === 'official' ? l.outcome.value * l.credits : 0), 0), credits: clean(off.reduce((s, l) => s + l.credits, 0)) },
    remaining: clean(lines.filter((l) => willCount(l) && !isOfficial(l)).reduce((s, l) => s + l.credits, 0)),
  };
}

/** Known and remaining for the cumulative target (same scale as the default system, retake rule applied). */
export function cumulativeTargetParts(data: Pick<AcademicData, 'semesters' | 'courses' | 'results' | 'components' | 'systems'>): { known: { sum: number; credits: number }; remaining: number } | null {
  const def = defaultSystem(data.systems);
  if (!def) return null;
  const lines: CourseLine[] = [];
  for (const s of data.semesters) {
    const sys = systemFor(s, data.systems);
    if (sys && sameScale(sys, def)) lines.push(...semesterLines(data, s.id, sys));
  }
  const repeats = data.results.filter((r) => r.retakeOf && lines.some((l) => l.course.id === r.courseId) && lines.some((l) => l.course.id === r.retakeOf));
  if (repeats.length && !def.retake) return null;
  const drop = new Set(def.retake === 'replace' ? repeats.map((r) => r.retakeOf as string) : []);
  const parts = semesterTargetParts(lines.filter((l) => !drop.has(l.course.id)));
  if (def.priorHours !== null && def.priorValue !== null) {
    parts.known = { sum: parts.known.sum + def.priorHours * def.priorValue, credits: clean(parts.known.credits + def.priorHours) };
  }
  return parts;
}

export const targetFor = (targets: GpaTarget[], semesterId: string | null): GpaTarget | undefined => targets.find((t) => t.semesterId === semesterId);

// ------------------------------------------------------------------ forms

export type Errors<K extends string> = Partial<Record<K, string>>;
/** A decimal typed by the student ("3.5", "3,5", Arabic-Indic digits) → number, or null if not a number. */
export function parseNum(raw: string): number | null {
  const s = raw.trim().replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u066B,]/g, '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}
const decimals = (v: number, n: number): boolean => Math.abs(Math.round(v * 10 ** n) - v * 10 ** n) < 1e-6;

export interface BoundaryDraft { letter: string; min: string; points: string }
export interface SystemDraft {
  name: string; kind: GradingSystem['kind']; maxPoints: string; boundaries: BoundaryDraft[]; rounding: Rounding; retake: '' | 'replace' | 'all';
  isDefault: boolean; priorHours: string; priorValue: string;
}
const s2 = (v: number | null): string => (v === null ? '' : String(v));
export function systemDraftOf(s: GradingSystemInput): SystemDraft {
  return {
    name: s.name, kind: s.kind, maxPoints: s2(s.maxPoints), rounding: s.rounding, retake: s.retake ?? '', isDefault: s.isDefault,
    priorHours: s2(s.priorHours), priorValue: s2(s.priorValue),
    boundaries: sortedBoundaries(s).map((b) => ({ letter: b.letter, min: String(b.min), points: s2(b.points) })),
  };
}
export type SystemField = 'name' | 'maxPoints' | 'boundaries' | 'prior';
/** Same rules as the database (private.grading_row and the table checks). Error keys: product.student.grades.v.* */
export function validateSystem(d: SystemDraft): { errors: Errors<SystemField>; rows: Record<number, string> } {
  const e: Errors<SystemField> = {};
  const rows: Record<number, string> = {};
  if (!d.name.trim()) e.name = 'required'; else if (d.name.trim().length > 80) e.name = 'tooLong';
  const max = parseNum(d.maxPoints);
  if (d.kind === 'points' && (max === null || max <= 0 || max > 10 || !decimals(max, 2))) e.maxPoints = 'maxPoints';
  if (d.boundaries.length > 30) e.boundaries = 'tooMany';
  if (d.kind === 'points' && d.boundaries.length === 0) e.boundaries = 'needZero';
  const mins = new Set<number>();
  const letters = new Set<string>();
  d.boundaries.forEach((b, i) => {
    const min = parseNum(b.min);
    const pts = parseNum(b.points);
    const letter = b.letter.trim();
    if (!letter || letter.length > 6) rows[i] = 'letter';
    else if (letters.has(letter.toLowerCase())) rows[i] = 'letterTwice';
    else if (min === null || min > 100 || !decimals(min, 2)) rows[i] = 'min';
    else if (mins.has(min)) rows[i] = 'minTwice';
    else if (d.kind === 'points' && (pts === null || (max !== null && pts > max) || !decimals(pts, 3))) rows[i] = 'points';
    letters.add(letter.toLowerCase());
    if (min !== null) mins.add(min);
  });
  if (d.kind === 'points' && d.boundaries.length > 0 && !mins.has(0) && !Object.keys(rows).length) e.boundaries = 'needZero';
  if (Object.keys(rows).length) e.boundaries = e.boundaries ?? 'rows';
  const ph = d.priorHours.trim() ? parseNum(d.priorHours) : null;
  const pv = d.priorValue.trim() ? parseNum(d.priorValue) : null;
  if ((d.priorHours.trim() === '') !== (d.priorValue.trim() === '')) e.prior = 'priorBoth';
  else if (d.priorHours.trim()) {
    const cap = d.kind === 'percent' ? 100 : max ?? 0;
    if (ph === null || ph <= 0 || ph > 400 || !decimals(ph * 2, 0)) e.prior = 'priorHours';
    else if (pv === null || pv > cap || !decimals(pv, 3)) e.prior = 'priorValue';
  }
  return { errors: e, rows };
}
export function systemInputOf(d: SystemDraft): GradingSystemInput {
  const max = d.kind === 'points' ? parseNum(d.maxPoints) : null;
  return {
    name: d.name.trim(), kind: d.kind, maxPoints: max, rounding: d.rounding, retake: d.retake || null, isDefault: d.isDefault,
    priorHours: d.priorHours.trim() ? parseNum(d.priorHours) : null, priorValue: d.priorValue.trim() ? parseNum(d.priorValue) : null,
    boundaries: d.boundaries.map((b) => ({ letter: b.letter.trim(), min: parseNum(b.min) ?? 0, points: d.kind === 'points' ? parseNum(b.points) : null })),
  };
}

export interface ComponentDraft { name: string; weight: string; maxScore: string; score: string; expected: boolean; isFinal: boolean }
export type ComponentField = 'name' | 'weight' | 'maxScore' | 'score';
export const blankComponent = (): ComponentDraft => ({ name: '', weight: '', maxScore: '100', score: '', expected: false, isFinal: false });
export const componentDraftOf = (c: GradeComponent): ComponentDraft => ({
  name: c.name, weight: String(c.weight), maxScore: String(c.maxScore), score: s2(c.score), expected: c.expected, isFinal: c.isFinal,
});
/** `otherWeights` = the weights of the course's other components (the total stays ≤ 100). */
export function validateComponent(d: ComponentDraft, otherWeights: number): Errors<ComponentField> {
  const e: Errors<ComponentField> = {};
  if (!d.name.trim()) e.name = 'required'; else if (d.name.trim().length > 80) e.name = 'tooLong';
  const w = parseNum(d.weight);
  if (w === null || w <= 0 || w > 100 || !decimals(w, 2)) e.weight = 'weight';
  else if (clean(otherWeights + w) > 100) e.weight = 'weightsOver';
  const m = parseNum(d.maxScore);
  if (m === null || m <= 0 || m > 10000 || !decimals(m, 2)) e.maxScore = 'maxScore';
  if (d.score.trim()) {
    const sc = parseNum(d.score);
    if (sc === null || !decimals(sc, 2)) e.score = 'score';
    else if (m !== null && sc > m) e.score = 'scoreOver';
  } else if (d.expected) e.score = 'expectedNeedsScore';
  return e;
}
export function componentInputOf(d: ComponentDraft, courseId: string, position: number): Omit<GradeComponent, 'id'> {
  const score = d.score.trim() ? parseNum(d.score) : null;
  return { courseId, name: d.name.trim(), weight: parseNum(d.weight) ?? 0, maxScore: parseNum(d.maxScore) ?? 100, score, expected: score !== null && d.expected, isFinal: d.isFinal, position };
}

/** A typed target in the scale (0 < v ≤ max, up to 3 decimals). */
export function validTarget(raw: string, max: number): number | null {
  const v = parseNum(raw);
  return v !== null && v > 0 && v <= max && decimals(v, 3) ? v : null;
}
/** A percentage 0–100 with at most 2 decimals. */
export function validPercent(raw: string): number | null {
  const v = parseNum(raw);
  return v !== null && v <= 100 && decimals(v, 2) ? v : null;
}
