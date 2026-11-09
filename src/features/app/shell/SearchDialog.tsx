import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Modal, TextField } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon, type IconName } from '../../../components/icons/Icon';
import { useQuery } from '../../../services/data/DataGate';
import { QueryView } from '../common';
import { appHref } from '../nav';

interface Hit { id: string; label: string; meta: string; href: string; icon: IconName }

/** Search over the sample data only (plan §3.2). Nothing leaves the page. */
function Results({ term, onPick }: { term: string; onPick: () => void }) {
  const { t } = useApp();
  const q = useQuery(async (r) => {
    const [courses, tasks, exams, notes] = await Promise.all([r.courses.list(), r.tasks.list(), r.exams.list(), r.notes.list()]);
    return { courses, tasks, exams, notes };
  });
  return (
    <QueryView q={q} label={t('student.search.data')} lines={2}>
      {(d) => {
        const norm = (s: string) => s.toLocaleLowerCase();
        const needle = norm(term.trim());
        if (!needle) return <p className="st-muted">{t('student.search.hint')}</p>;
        const courseName = (id: string | null) => d.courses.find((c) => c.id === id)?.name ?? t('student.common.general');
        const hits: Hit[] = [
          ...d.courses.filter((c) => norm(`${c.name} ${c.code}`).includes(needle)).map((c) => ({ id: c.id, label: c.name, meta: t('student.search.kindCourse'), href: appHref('courses', c.id), icon: 'book' as IconName })),
          ...d.tasks.filter((x) => norm(x.title).includes(needle)).map((x) => ({ id: x.id, label: x.title, meta: `${t('student.search.kindTask')} · ${courseName(x.courseId)}`, href: appHref('tasks'), icon: 'tasks' as IconName })),
          ...d.exams.filter((x) => norm(x.title).includes(needle) || norm(courseName(x.courseId)).includes(needle)).map((x) => ({ id: x.id, label: `${x.title} — ${courseName(x.courseId)}`, meta: t('student.search.kindExam'), href: appHref('exams'), icon: 'flag' as IconName })),
          ...d.notes.filter((x) => norm(`${x.title} ${x.excerpt}`).includes(needle)).map((x) => ({ id: x.id, label: x.title, meta: `${t('student.search.kindNote')} · ${courseName(x.courseId)}`, href: appHref('courses', x.courseId, 'notes'), icon: 'edit' as IconName })),
        ].slice(0, 20);
        if (!hits.length) return <EmptyState icon="search" title={t('student.search.none', { q: term.trim() })} />;
        return (
          <>
            <p className="visually-hidden" role="status">{t('student.search.count', { n: hits.length })}</p>
            <ul className="st-search__list">
              {hits.map((h) => (
                <li key={h.id}>
                  <a href={h.href} className="st-search__hit" onClick={onPick}>
                    <Icon name={h.icon} size={18} />
                    <span className="st-search__label">{h.label}</span>
                    <span className="st-search__meta">{h.meta}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        );
      }}
    </QueryView>
  );
}

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useApp();
  const [term, setTerm] = useState('');
  return (
    <Modal open={open} onClose={onClose} title={t('student.search.title')} initialFocus="input">
      <div className="st-search">
        <TextField label={t('student.search.label')} hint={t('student.search.scope')} type="search" value={term}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value)} autoComplete="off" />
        <Results term={term} onPick={onClose} />
      </div>
    </Modal>
  );
}
