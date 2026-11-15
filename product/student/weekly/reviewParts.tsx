import { useEffect, useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button } from '../../../src/components/ui';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { formatDay } from '../courses/parts';
import { loadLectureReviews, recordLectureReview, type AcademicData, type Lecture, type LectureReview } from '../courses/api';
import { lectureNumbers } from '../schedule/model';
import { useLectureName } from '../schedule/parts';
import { DEFAULT_LADDER, RATINGS, afterReview, dueReviews, reviewState, type ReviewRating } from './reviews';
import { W } from './keys';

export const ladderOf = (data: AcademicData): number[] => data.reviewSettings.lectureLadder?.length ? data.reviewSettings.lectureLadder : DEFAULT_LADDER;

/** Lecture page: where the lecture stands on her ladder, the three answers after a review, and its review log (W-2 a). */
export function LectureReviewCard({ l, data }: { l: Lecture; data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { act, writeReason, today } = useAcademic();
  const ladder = ladderOf(data);
  const st = reviewState(l, ladder, settings.timeZone);
  const [log, setLog] = useState<LectureReview[] | null>(null);
  const [busy, setBusy] = useState<ReviewRating | null>(null);
  const key = `${l.id}|${l.reviewStep ?? 0}|${l.reviewDue ?? ''}`;
  useEffect(() => {
    let alive = true;
    loadLectureReviews(l.id).then((r) => { if (alive) setLog(r); }).catch(() => { if (alive) setLog([]); });
    return () => { alive = false; };
  }, [key, l.id]);
  const n = (x: number) => formatNumber(x, fmt);
  const rate = async (rating: ReviewRating) => {
    if (st.kind !== 'scheduled' || busy || writeReason) return;
    const next = afterReview(st.step, rating, ladder, today);
    setBusy(rating);
    await act(() => recordLectureReview(l.id, rating, next.step, next.due),
      next.due ? t(`${W}.review.toast`, { day: formatDay(next.due, fmt) }) : t(`${W}.review.toastComplete`));
    setBusy(null);
  };
  return (
    <div className="st-stack" data-testid="lecture-review" data-state={st.kind} data-step={st.kind === 'scheduled' ? st.step : ''} data-due={st.kind === 'scheduled' ? st.due : ''}>
      {st.kind === 'notStudied' && <p className="st-small st-muted">{t(`${W}.review.notStudied`)}</p>}
      {st.kind === 'complete' && <p className="st-small"><Badge tone="success">{t(`${W}.review.complete`)}</Badge></p>}
      {st.kind === 'scheduled' && (
        <>
          <p className="st-small">
            {t(`${W}.review.next`, { day: formatDay(st.due, fmt), step: n(st.step + 1), of: n(ladder.length) })}{' '}
            {st.due <= today && <span data-testid="review-due-badge"><Badge tone={st.due < today ? 'warning' : 'gold'}>{t(st.due < today ? `${W}.review.overdue` : `${W}.review.dueToday`)}</Badge></span>}
          </p>
          <p className="st-small st-muted">{t(`${W}.review.ask`)}</p>
          <div className="pc-actions">
            {RATINGS.map((r) => {
              const next = afterReview(st.step, r, ladder, today);
              return (
                <Button key={r} size="sm" variant={r === 'good' ? 'primary' : 'secondary'} loading={busy === r} disabledReason={writeReason} onClick={() => { void rate(r); }} data-testid={`review-${r}`}>
                  {t(`${W}.review.rating.${r}`)} · {next.due ? t(`${W}.review.after`, { day: formatDay(next.due, fmt) }) : t(`${W}.review.last`)}
                </Button>
              );
            })}
          </div>
        </>
      )}
      <p className="st-small st-muted">{t(`${W}.review.how`, { ladder: ladder.map(n).join(t('student.common.listSep')) })}</p>
      {log && log.length > 0 && (
        <ul className="st-list" data-testid="review-log" aria-label={t(`${W}.review.log`)}>
          {log.map((r) => (
            <li key={r.id} className="st-small" data-rating={r.rating}>
              {formatDay(r.reviewedAt.slice(0, 10), fmt)} · {t(`${W}.review.rating.${r.rating}`)} · {r.dueAfter ? t(`${W}.review.after`, { day: formatDay(r.dueAfter, fmt) }) : t(`${W}.review.last`)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Reviews due today" — inside "my study week". */
export function DueReviews({ data }: { data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const name = useLectureName();
  const numbers = lectureNumbers(data.lectures);
  const due = dueReviews(data.lectures, ladderOf(data), today, settings.timeZone);
  if (!due.length) return null;
  return (
    <div className="st-stack" data-testid="due-reviews" data-n={due.length}>
      <strong className="st-small">{t(`${W}.review.dueTitle`, { n: formatNumber(due.length, fmt) })}</strong>
      <ul className="st-list">
        {due.slice(0, 8).map((d) => (
          <li key={d.lecture.id} className="st-small" data-lecture={d.lecture.id}>
            <a href={appHref('lectures', d.lecture.id)}>{data.courses.find((c) => c.id === d.lecture.courseId)?.name} · {name(d.lecture, numbers.get(d.lecture.id))}</a>
            {d.due < today && <> · {t(`${W}.review.overdueSince`, { day: formatDay(d.due, fmt) })}</>}
          </li>
        ))}
      </ul>
    </div>
  );
}
