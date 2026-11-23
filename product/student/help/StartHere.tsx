import { useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatNumber } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import type { AcademicData } from '../courses/api';
import { useSpace } from '../space/SpaceProvider';
import './help.css';

/**
 * Phase 13D (Q-145) — "start here" for a new student, on the home page: semester → courses → timetable →
 * first task, each ticked from her own data. It goes away when all four are done, or when she hides it
 * (saved with «my space», so on every device; it never blocks anything).
 */
const P = 'product.student.help.start';

export function StartHere({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { space, ready, save } = useSpace();
  const [hiding, setHiding] = useState(false);
  const steps = [
    { id: 'semester', done: data.semesters.length > 0, href: appHref('courses', 'semesters') },
    { id: 'courses', done: data.courses.length > 0, href: appHref('courses') },
    { id: 'timetable', done: data.timetable.length > 0, href: appHref('timetable') },
    { id: 'task', done: data.tasks.length > 0, href: appHref('tasks') },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!ready || space.startHidden || left === 0) return null;
  const hide = async () => {
    setHiding(true);
    try { await save({ ...space, startHidden: true }); } catch { setHiding(false); }
  };
  return (
    <section className="sh-card" aria-labelledby="sh-title" data-testid="start-here" data-left={left}>
      <div className="sh-card__head">
        <h2 id="sh-title" className="sh-card__title">{t(`${P}.title`)}</h2>
        <Button size="sm" variant="ghost" loading={hiding} onClick={() => { void hide(); }} data-testid="start-here-hide">{t(`${P}.hide`)}</Button>
      </div>
      <p className="st-small st-muted">{t(`${P}.desc`, { done: formatNumber(steps.length - left, fmt), total: formatNumber(steps.length, fmt) })}</p>
      <ol className="sh-steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`sh-step${s.done ? ' is-done' : ''}`} data-step={s.id} data-done={s.done ? 'yes' : 'no'}>
            <span className="sh-step__dot" aria-hidden="true">{s.done ? <Icon name="check" size={14} /> : formatNumber(i + 1, fmt)}</span>
            <span className="sh-step__label">{t(`${P}.${s.id}`)}{s.done && <span className="visually-hidden"> — {t(`${P}.done`)}</span>}</span>
            {!s.done && <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={s.href}><span className="ui-btn__label">{t(`${P}.go`)}</span></a>}
          </li>
        ))}
      </ol>
    </section>
  );
}
