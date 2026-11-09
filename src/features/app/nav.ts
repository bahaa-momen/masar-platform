import type { IconName } from '../../components/icons/Icon';

/**
 * Student-app sitemap (plan §3.1, requirements §2.2): 5 groups, 18 sections.
 * In the preview every path starts with #app/; in Phase 2 it becomes /app/... in Next.js.
 */
export type SectionId =
  | 'home' | 'calendar' | 'notifications'
  | 'courses' | 'lectures' | 'library' | 'review' | 'assistant'
  | 'timetable' | 'tasks' | 'exams' | 'planner' | 'focus'
  | 'progress' | 'grades'
  | 'space' | 'settings' | 'subscription';

export type GroupId = 'today' | 'study' | 'planning' | 'performance' | 'mine';

export interface SectionDef {
  id: SectionId;
  icon: IconName;
  /** 'planned' = shown as "under construction" with its future phase number; never fake controls. */
  kind: 'interactive' | 'planned';
  /** Phase number of the planned section (requirements roadmap). */
  phase?: number;
}

export const GROUPS: Array<{ id: GroupId; sections: SectionDef[] }> = [
  { id: 'today', sections: [
    { id: 'home', icon: 'home', kind: 'interactive' },
    { id: 'calendar', icon: 'calendar', kind: 'interactive' },
    { id: 'notifications', icon: 'bell', kind: 'planned', phase: 8 },
  ] },
  { id: 'study', sections: [
    { id: 'courses', icon: 'book', kind: 'interactive' },
    { id: 'lectures', icon: 'layers', kind: 'interactive' },
    { id: 'library', icon: 'folder', kind: 'interactive' },
    { id: 'review', icon: 'cards', kind: 'planned', phase: 7 },
    { id: 'assistant', icon: 'spark', kind: 'planned', phase: 9 },
  ] },
  { id: 'planning', sections: [
    { id: 'timetable', icon: 'grid', kind: 'interactive' },
    { id: 'tasks', icon: 'tasks', kind: 'interactive' },
    { id: 'exams', icon: 'flag', kind: 'interactive' },
    { id: 'planner', icon: 'map', kind: 'planned', phase: 4 },
    { id: 'focus', icon: 'clock', kind: 'planned', phase: 4 },
  ] },
  { id: 'performance', sections: [
    { id: 'progress', icon: 'chart', kind: 'interactive' },
    { id: 'grades', icon: 'grad', kind: 'interactive' },
  ] },
  { id: 'mine', sections: [
    { id: 'space', icon: 'star', kind: 'interactive' },
    { id: 'settings', icon: 'settings', kind: 'interactive' },
    { id: 'subscription', icon: 'ticket', kind: 'interactive' },
  ] },
];

export const SECTIONS: SectionDef[] = GROUPS.flatMap((g) => g.sections);
export const sectionById = (id: string): SectionDef | undefined => SECTIONS.find((s) => s.id === id);

/** Mobile bottom bar (plan §3.2): home, timetable, quick add, tasks, more. */
export const BOTTOM_BAR: Array<SectionId | 'add' | 'more'> = ['home', 'timetable', 'add', 'tasks', 'more'];

export interface AppPath { section: string; rest: string[] }

/** "#app/courses/c-cs201/lectures" → { section: 'courses', rest: ['c-cs201', 'lectures'] }. */
export function parseAppHash(hash: string): AppPath | null {
  const h = decodeURIComponent(hash.replace(/^#/, ''));
  if (h === 'app') return null;
  if (!h.startsWith('app/')) return null;
  const parts = h.slice(4).split('/').filter(Boolean);
  if (!parts.length) return null;
  return { section: parts[0], rest: parts.slice(1) };
}

export const appHref = (...parts: string[]): string => `#app/${parts.map(encodeURIComponent).join('/')}`;
