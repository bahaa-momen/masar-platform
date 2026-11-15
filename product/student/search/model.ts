import type { AcademicData, QuickNote } from '../courses/api';
import { fold } from '../../library/shared';
import { appHref } from '../../../src/features/app/nav';

/**
 * Phase 8B — the global search (§23; Q-60 a): in the browser, over what the student's own session
 * already reads (so it can only ever find what she may see). Arabic letter forms and diacritics are
 * folded (fold), every word must match, and a match in the title ranks first.
 * Unit-tested by tests/product/unit-capture.mjs. File contents are searched in the database
 * (Phase 9A: file_text_search, shown by library/content.tsx ContentHits).
 */
export const SEARCH_KINDS = ['course', 'lecture', 'task', 'exam', 'event', 'file', 'deck', 'card', 'question', 'public', 'note'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchEntry {
  kind: SearchKind; id: string;
  /** the record's own title ('' for a lecture without one: the page names it by course and number) */
  title: string;
  /** a second line: course, date, deck… */
  sub: string;
  courseName: string; number: number | null;
  href: string;
  /** folded title and folded everything (title first) */
  hayTitle: string; hay: string;
}

export type SearchData = Pick<AcademicData, 'courses' | 'lectures' | 'tasks' | 'exams' | 'events' | 'files' | 'folders' | 'decks' | 'cards' | 'questions' | 'publicItems'>;
const SEP = ' \u0001 ';

export function buildIndex(d: SearchData, notes: QuickNote[]): SearchEntry[] {
  const courseName = (id: string | null) => (id ? d.courses.find((c) => c.id === id)?.name ?? '' : '');
  const out: SearchEntry[] = [];
  const add = (e: Omit<SearchEntry, 'hayTitle' | 'hay' | 'courseName' | 'number'> & { courseName?: string; number?: number | null }, more: string[]) => {
    const cn = e.courseName ?? '';
    out.push({ ...e, courseName: cn, number: e.number ?? null, hayTitle: fold(e.title), hay: fold([e.title, e.sub, cn, ...more].filter(Boolean).join(SEP)) });
  };
  for (const c of d.courses) add({ kind: 'course', id: c.id, title: c.name, sub: c.code, href: appHref('courses', c.id) }, [c.code, ...c.instructors, c.description, c.notes]);
  for (const l of d.lectures) {
    const cn = courseName(l.courseId);
    add({ kind: 'lecture', id: l.id, title: l.title, sub: l.topic, courseName: cn, number: l.number, href: appHref('lectures', l.id) }, [l.topic, l.notes]);
  }
  for (const x of d.tasks) if (!x.archivedAt) add({ kind: 'task', id: x.id, title: x.title, sub: courseName(x.courseId), courseName: courseName(x.courseId), href: appHref('tasks', x.id) }, [x.description]);
  for (const x of d.exams) add({ kind: 'exam', id: x.id, title: x.title, sub: courseName(x.courseId), courseName: courseName(x.courseId), href: appHref('exams', x.id) }, [x.topics, x.notes, x.location]);
  for (const x of d.events) if (!x.cancelledAt) add({ kind: 'event', id: x.id, title: x.title, sub: x.location, href: appHref('calendar', 'event', x.id) }, [x.location, x.notes]);
  for (const f of d.files) {
    if (f.status !== 'ready') continue;
    const folder = f.folderId ? d.folders.find((x) => x.id === f.folderId)?.name ?? '' : '';
    add({ kind: 'file', id: f.id, title: f.name, sub: folder, href: f.folderId ? appHref('library', 'f', f.folderId) : appHref('library') }, f.tags);
  }
  for (const k of d.decks) add({ kind: 'deck', id: k.id, title: k.name, sub: courseName(k.courseId), courseName: courseName(k.courseId), href: appHref('review', 'deck', k.id) }, [k.description]);
  for (const c of d.cards) {
    const deck = d.decks.find((k) => k.id === c.deckId);
    add({ kind: 'card', id: c.id, title: c.front.split('\n')[0].slice(0, 160), sub: deck?.name ?? '', href: appHref('review', 'deck', c.deckId) }, [c.front, c.back, c.topic]);
  }
  for (const q of d.questions) add({ kind: 'question', id: q.id, title: q.prompt.split('\n')[0].slice(0, 160), sub: courseName(q.courseId), courseName: courseName(q.courseId), href: appHref('review', 'questions') }, [q.prompt, q.answer, q.explanation, q.topic, ...q.options]);
  for (const i of d.publicItems) add({ kind: 'public', id: i.id, title: i.title, sub: [i.courseName, i.university].filter(Boolean).join(' · '), href: appHref('library', 'public') }, [i.description, i.courseCode, i.specialization, i.author, i.fileName, ...i.tags]);
  for (const n of notes) add({ kind: 'note', id: n.id, title: n.body.split('\n')[0].slice(0, 160), sub: '', href: appHref('space', 'ideas') }, [n.body]);
  return out;
}

/** Every word of `q` must be found; title matches rank first, then a word that starts the title. */
export function searchIndex(index: SearchEntry[], q: string, kind: SearchKind | 'all' = 'all', limit = 80): SearchEntry[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: Array<[SearchEntry, number]> = [];
  for (const e of index) {
    if (kind !== 'all' && e.kind !== kind) continue;
    if (!words.every((w) => e.hay.includes(w))) continue;
    let score = 0;
    for (const w of words) {
      if (e.hayTitle.startsWith(w)) score += 3;
      else if (e.hayTitle.includes(` ${w}`)) score += 2;
      else if (e.hayTitle.includes(w)) score += 1;
    }
    scored.push([e, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || SEARCH_KINDS.indexOf(a[0].kind) - SEARCH_KINDS.indexOf(b[0].kind) || a[0].title.localeCompare(b[0].title))
    .slice(0, limit).map(([e]) => e);
}

/** How many results of each kind (for the filter). */
export function countByKind(index: SearchEntry[], q: string): Record<SearchKind, number> {
  const all = searchIndex(index, q, 'all', Number.MAX_SAFE_INTEGER);
  const out = Object.fromEntries(SEARCH_KINDS.map((k) => [k, 0])) as Record<SearchKind, number>;
  for (const e of all) out[e.kind] += 1;
  return out;
}
