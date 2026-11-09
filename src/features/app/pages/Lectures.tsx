import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Segmented, Select } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { formatNumber } from '../../../lib/format';
import type { LectureStatus } from '../../../services/data/types';
import { PageHeader, QueryView, SampleBadge } from '../common';
import { useStudy } from '../useStudy';
import { LectureTable } from './items';

const FILTERS: Array<LectureStatus | 'all'> = ['all', 'upcoming', 'attended', 'backlog', 'missed'];

export function LecturesPage() {
  const { t, fmt } = useApp();
  const q = useStudy();
  const [status, setStatus] = useState<LectureStatus | 'all'>('all');
  const [course, setCourse] = useState('');
  return (
    <div className="st-page" data-page="lectures">
      <PageHeader title={t('student.nav.lectures')} badge={<SampleBadge />} description={t('student.lectures.desc')} />
      <QueryView q={q} label={t('student.nav.lectures')} lines={8}>
        {(d) => {
          if (!d.lectures.length) return <EmptyState icon="layers" title={t('student.lectures.none')} />;
          const byCourse = d.lectures.filter((l) => !course || l.courseId === course);
          const count = (s: LectureStatus | 'all') => byCourse.filter((l) => s === 'all' || l.status === s).length;
          const rows = byCourse.filter((l) => status === 'all' || l.status === status)
            .sort((a, b) => (status === 'upcoming' ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));
          return (
            <>
              <div className="st-filters">
                <Segmented legend={t('student.lectures.status')} name="lec-status" value={status} onChange={(v) => setStatus(v as LectureStatus | 'all')}
                  options={FILTERS.map((s) => ({ value: s, label: `${t(`student.lectures.st.${s}`)} (${formatNumber(count(s), fmt)})` }))} />
                <Select label={t('student.form.course')} value={course} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCourse(e.target.value)} placeholder={t('student.common.allCourses')}
                  options={d.courses.map((c) => ({ value: c.id, label: c.name }))} />
              </div>
              <p className="st-small st-muted">{t('student.lectures.legend')}</p>
              <LectureTable lectures={rows} courses={d.courses} caption={t('student.lectures.caption', { n: formatNumber(rows.length, fmt) })} />
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
