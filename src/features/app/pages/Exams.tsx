import { useApp } from '../../../i18n/I18nProvider';
import { Button } from '../../../components/ui';
import { useClock } from '../../../lib/clock';
import { PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { useStudy } from '../useStudy';
import { ExamCards } from './items';

export function ExamsPage() {
  const { t } = useApp();
  const { now } = useClock();
  const reason = useWriteReason();
  const q = useStudy();
  return (
    <div className="st-page" data-page="exams">
      <PageHeader title={t('student.nav.exams')} badge={<SampleBadge />} description={t('student.exams.desc')}
        actions={<Button variant="primary" icon="plus" disabledReason={reason}>{t('student.quick.exam')}</Button>} />
      <QueryView q={q} label={t('student.nav.exams')} lines={6}>
        {(d) => {
          const upcoming = d.exams.filter((x) => new Date(x.startsAt) > now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
          const past = d.exams.filter((x) => new Date(x.startsAt) <= now).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
          return (
            <>
              <section className="st-section" aria-labelledby="ex-up"><h2 id="ex-up" className="st-section__title">{t('student.exams.upcoming')}</h2><ExamCards exams={upcoming} courses={d.courses} /></section>
              {past.length > 0 && <section className="st-section" aria-labelledby="ex-past"><h2 id="ex-past" className="st-section__title">{t('student.exams.past')}</h2><ExamCards exams={past} courses={d.courses} /></section>}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
