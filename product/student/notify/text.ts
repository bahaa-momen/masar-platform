import { useCallback } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { formatDuration, formatNumber } from '../../../src/lib/format';
import type { Notice } from './model';

/** Texts: product.student.notify.* */
export const N = 'product.student.notify';

/** The title and the detail line of a notification, in the student's language. */
export function useNoticeText(): (n: Notice) => { title: string; detail: string } {
  const { t, fmt } = useApp();
  return useCallback((n: Notice) => {
    const num = (v: number) => formatNumber(v, fmt);
    const course = n.courseName ? ` · ${n.courseName}` : '';
    const K = `${N}.kinds.${n.kind}`;
    switch (n.kind) {
      case 'task_due': return { title: t(`${K}.title`, { title: n.title }), detail: t(`${K}.detail`, { n: num(n.n) }) + course };
      case 'task_late': return { title: t(`${K}.title`, { title: n.title }), detail: (n.n ? t(`${K}.detail`, { n: num(n.n) }) : t(`${K}.today`)) + course };
      case 'lecture_soon': {
        const name = n.title || (n.lecture?.number ? t(`${N}.lectureN`, { course: n.courseName, n: num(n.lecture.number) }) : n.courseName);
        return { title: t(`${K}.title`, { title: name }), detail: (n.n > 0 ? t(`${K}.detail`, { n: num(n.n) }) : t(`${K}.now`)) + (n.title ? course : '') };
      }
      case 'exam_soon': return { title: t(`${K}.title`, { title: n.title }), detail: t(`${K}.detail`, { n: num(n.n) }) + course };
      case 'review_due': return { title: t(`${K}.title`), detail: t(`${K}.detail`, { n: num(n.n) }) };
      case 'reminder': return n.title
        ? { title: t(`${K}.title`, { title: n.title }), detail: (n.note || t(`${K}.detail`)) + course }
        : { title: t(`${K}.title`, { title: n.note ?? '' }), detail: t(`${K}.free`) };
      case 'plan_missing': return { title: t(`${K}.title`), detail: t(`${K}.detail`) };
      case 'semester_end': return { title: t(`${K}.title`, { title: n.title }), detail: n.n > 0 ? t(`${K}.detail`, { n: num(n.n) }) : t(`${K}.today`) };
      case 'goal_done': return { title: t(`${K}.title`, { title: n.title }), detail: t(`${K}.detail`) + course };
      case 'study_goal': return { title: t(`${K}.title`), detail: t(`${K}.detail`, { goal: formatDuration(n.n * 60000, fmt) }) };
      case 'sub_expiring': return { title: t(`${K}.title`), detail: t(`${K}.detail`, { n: num(n.n) }) };
      case 'sub_readonly': return { title: t(`${K}.title`), detail: t(`${K}.detail`) };
      case 'announcement': return { title: n.title, detail: n.announcement?.body ?? '' };
      case 'ticket_reply': return { title: t(`${K}.title`, { title: n.title }), detail: t(`${K}.detail`) };
      case 'deletion_staff': case 'deletion_rejected': return { title: t(`${K}.title`), detail: t(`${K}.detail`, { reason: n.title }) };
      default: return { title: '', detail: '' };
    }
  }, [t, fmt]);
}

