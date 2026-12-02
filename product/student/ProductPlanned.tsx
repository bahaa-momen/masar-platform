import { useApp } from '../../src/i18n/I18nProvider';
import { Badge } from '../../src/components/ui';
import { PlannedNotice } from '../../src/components/states';
import { PageHeader } from '../../src/features/app/common';
import type { SectionDef, SectionId } from '../../src/features/app/nav';

/** Sections that already work for a real student: Phase 2 (P2-2), Phase 3A (courses), Phase 3B-1, Phase 3B-2, 4A, 4B, 5A (grades), 5B, 6A (library), 7A (review), 8A (notifications), 8B (space: the ideas box), 9B (assistant: its state, consent and limits — the AI features themselves come in 9C/9D). */
export const PRODUCT_LIVE = new Set<string>(['notebook', 'settings', 'subscription', 'courses', 'timetable', 'lectures', 'calendar', 'home', 'tasks', 'exams', 'focus', 'planner', 'grades', 'progress', 'library', 'review', 'notifications', 'space', 'assistant']);

/** Roadmap phase that builds each section (Phase 0 roadmap, D-12 split of Phase 3). */
export const PRODUCT_PHASE: Record<SectionId, string> = {
  home: '3B', calendar: '3B', notifications: '8',
  courses: '3A', lectures: '3B', library: '6', review: '7', assistant: '9',
  timetable: '3B', tasks: '3B', exams: '3B', planner: '4', focus: '4',
  progress: '5', grades: '5',
  space: '8', settings: '2', subscription: '2',
};

/** "Built in phase X": no fake controls and no sample data (P2-2). */
export function ProductPlanned({ section }: { section: SectionDef }) {
  const { t } = useApp();
  const n = PRODUCT_PHASE[section.id];
  const desc = section.kind === 'planned' ? `student.planned.${section.id}` : `product.student.planned.${section.id}`;
  return (
    <div className="st-page" data-page={section.id} data-testid="product-planned">
      <PageHeader title={t(`student.nav.${section.id}`)} badge={<Badge tone="neutral">{t('student.planned.badge', { n })}</Badge>} />
      <PlannedNotice title={t('student.planned.title', { n })} description={t(desc)} />
      <p className="st-muted">{t('product.student.planned.note')}</p>
    </div>
  );
}
