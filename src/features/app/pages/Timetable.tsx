import { useState } from 'react';
import type { CSSProperties } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { Badge, Button, Modal, Segmented } from '../../../components/ui';
import { AccountStatusBanner, EmptyState } from '../../../components/states';
import { useClock } from '../../../lib/clock';
import { addDaysKey, dayKey, noonOf, parseHm, startOfWeekKey, weekdayOfKey } from '../../../lib/tz';
import { formatDate, formatNumber, formatTime } from '../../../lib/format';
import { findConflicts, lanes } from '../../../lib/conflicts';
import type { TimetableEntry } from '../../../services/data/types';
import { CourseTag, PageHeader, QueryView, SampleBadge, useWriteReason } from '../common';
import { useStudentPrefs } from '../state';
import { appHref } from '../nav';
import { useStudy, type StudyData } from '../useStudy';

const SLOT = 30;

export function TimetablePage() {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const { prefs } = useStudentPrefs();
  const reason = useWriteReason();
  const q = useStudy();
  const [view, setView] = useState<'grid' | 'day'>('grid');
  const [open, setOpen] = useState<TimetableEntry | null>(null);
  const tz = settings.timeZone;
  const weekStartKey = startOfWeekKey(dayKey(now, tz), prefs.weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(weekStartKey, i));
  const todayKey = dayKey(now, tz);
  const [day, setDay] = useState<string | null>(null);
  const selDay = day && days.includes(day) ? day : todayKey;

  const wall = (key: string, hm: string) => { const { h, m } = parseHm(hm); const d = noonOf(key, tz); return new Date(d.getTime() + ((h - 12) * 60 + m) * 60000); };
  const hm = (key: string, v: string) => formatTime(wall(key, v), fmt);
  const dayLabel = (key: string) => formatDate(noonOf(key, tz), { ...fmt }, 'short');

  return (
    <div className="st-page" data-page="timetable">
      <PageHeader title={t('student.nav.timetable')} badge={<SampleBadge />} description={t('student.timetable.desc')}
        actions={<>
          <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('calendar', 'week', weekStartKey)}><span className="ui-btn__label">{t('student.timetable.toCalendar')}</span></a>
          <Button variant="primary" icon="plus" disabledReason={reason}>{t('student.timetable.add')}</Button>
        </>} />
      <QueryView q={q} label={t('student.nav.timetable')} lines={8}>
        {(d: StudyData) => {
          if (!d.timetable.length) return <EmptyState icon="grid" title={t('student.timetable.empty')} />;
          const conflicts = findConflicts(d.timetable);
          const conflictIds = new Set(conflicts.flatMap(([a, b]) => [a.id, b.id]));
          const lane = lanes(d.timetable);
          const startMin = Math.min(...d.timetable.map((e) => { const p = parseHm(e.start); return p.h * 60; }));
          const endMin = Math.max(...d.timetable.map((e) => { const p = parseHm(e.end); return Math.ceil((p.h * 60 + p.m) / 60) * 60; }));
          const rows = (endMin - startMin) / SLOT;
          const course = (id: string) => d.courses.find((c) => c.id === id)!;
          const label = (e: TimetableEntry) => t('student.timetable.slotSr', {
            course: course(e.courseId).name, kind: t(`student.timetable.kind.${e.kind}`), day: t(`student.weekdays.long.${e.weekday}`),
            from: hm(todayKey, e.start), to: hm(todayKey, e.end), room: e.room,
          }) + (conflictIds.has(e.id) ? ` — ${t('student.timetable.conflict')}` : '');
          return (
            <>
              {conflicts.length > 0 && (
                <AccountStatusBanner kind="expiring" title={t('student.timetable.conflictsTitle', { n: formatNumber(conflicts.length, fmt) })}
                  description={<ul className="st-plain">{conflicts.map(([a, b]) => (
                    <li key={`${a.id}-${b.id}`}>{t('student.timetable.conflictLine', { day: t(`student.weekdays.long.${a.weekday}`), a: course(a.courseId).name, b: course(b.courseId).name, from: hm(todayKey, b.start), to: hm(todayKey, a.end) })}</li>
                  ))}</ul>} />
              )}
              <div className="st-filters st-tt-switch">
                <Segmented legend={t('student.timetable.view')} name="tt-view" value={view} onChange={(v) => setView(v as 'grid' | 'day')}
                  options={[{ value: 'grid', label: t('student.timetable.grid') }, { value: 'day', label: t('student.timetable.day') }]} />
              </div>
              <div className={`st-tt ${view === 'day' ? 'is-list' : ''}`} style={{ '--rows': rows } as CSSProperties} data-testid="tt-grid">
                <div className="st-tt__corner" aria-hidden="true" />
                {days.map((k, i) => (
                  <div key={k} className={`st-tt__day ${k === todayKey ? 'is-today' : ''}`} style={{ gridColumn: i + 2, gridRow: 1 }}>
                    <span className="st-tt__dname">{t(`student.weekdays.short.${weekdayOfKey(k)}`)}</span>
                    <span className="st-small st-muted">{dayLabel(k)}</span>
                  </div>
                ))}
                {Array.from({ length: rows / 2 }, (_, i) => (
                  <div key={i} className="st-tt__hour st-small st-muted" style={{ gridColumn: 1, gridRow: `${2 + i * 2} / span 2` }}>
                    {hm(todayKey, `${String(Math.floor(startMin / 60) + i).padStart(2, '0')}:00`)}
                  </div>
                ))}
                {days.map((k, i) => <div key={`bg-${k}`} className="st-tt__col" style={{ gridColumn: i + 2, gridRow: `2 / span ${rows}` }} aria-hidden="true" />)}
                {d.timetable.map((e) => {
                  const col = days.findIndex((k) => weekdayOfKey(k) === e.weekday);
                  const s = parseHm(e.start); const en = parseHm(e.end);
                  const r0 = (s.h * 60 + s.m - startMin) / SLOT; const r1 = (en.h * 60 + en.m - startMin) / SLOT;
                  const c = course(e.courseId);
                  const l = lane.get(e.id)!;
                  return (
                    <button key={e.id} type="button" data-entry={e.id} aria-label={label(e)}
                      className={`st-tt__slot st-tone--${c.tone} ${conflictIds.has(e.id) ? 'has-conflict' : ''}`}
                      style={{ gridColumn: col + 2, gridRow: `${2 + r0} / ${2 + r1}`, '--lane': l.lane, '--lanes': l.of } as CSSProperties}
                      onClick={() => setOpen(e)}>
                      <span className="st-tt__name">{c.name}</span>
                      <span className="st-small num st-tt__time"><bdi>{hm(todayKey, e.start)}</bdi><span className="st-tt__end"> – <bdi>{hm(todayKey, e.end)}</bdi></span></span>
                      <span className="st-small" dir="ltr">{e.room}</span>
                    </button>
                  );
                })}
              </div>
              <section className={`st-tt-day ${view === 'day' ? 'is-on' : ''}`} aria-label={t('student.timetable.day')} data-testid="tt-day">
                <Segmented legend={t('student.timetable.pickDay')} name="tt-day" value={selDay} onChange={setDay}
                  options={days.map((k) => ({ value: k, label: `${t(`student.weekdays.short.${weekdayOfKey(k)}`)} ${dayLabel(k)}` }))} />
                {(() => {
                  const list = d.timetable.filter((e) => e.weekday === weekdayOfKey(selDay)).sort((a, b) => a.start.localeCompare(b.start));
                  return (
                    <div className="st-tt-list__day">
                      <h2 className="st-section__title">{t(`student.weekdays.long.${weekdayOfKey(selDay)}`)} <span className="st-small st-muted">{dayLabel(selDay)}</span></h2>
                      {list.length === 0 ? <p className="st-muted st-small">{t('student.timetable.free')}</p> : (
                        <ul className="st-list">{list.map((e) => (
                          <li key={e.id} className="st-list__row" data-day-entry={e.id}>
                            <span className="num st-small">{hm(todayKey, e.start)} – {hm(todayKey, e.end)}</span>
                            <button type="button" className="st-linkbtn st-list__main" onClick={() => setOpen(e)} aria-label={label(e)}>
                              <CourseTag name={course(e.courseId).name} tone={course(e.courseId).tone} />
                              <span className="st-small st-muted"> · {t(`student.timetable.kind.${e.kind}`)} · <bdi dir="ltr">{e.room}</bdi></span>
                            </button>
                            {conflictIds.has(e.id) && <Badge tone="danger">{t('student.timetable.conflict')}</Badge>}
                          </li>
                        ))}</ul>
                      )}
                    </div>
                  );
                })()}
              </section>
              <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={open ? course(open.courseId).name : ''}
                footer={open ? <>
                  <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('courses', open.courseId, 'lectures')} onClick={() => setOpen(null)}><span className="ui-btn__label">{t('student.timetable.openCourse')}</span></a>
                  <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('calendar', 'week', weekStartKey)} onClick={() => setOpen(null)}><span className="ui-btn__label">{t('student.timetable.toCalendar')}</span></a>
                  <Button icon="edit" disabledReason={reason}>{t('student.timetable.edit')}</Button>
                </> : undefined}>
                {open && (
                  <dl className="st-dl">
                    <dt>{t('student.timetable.when')}</dt><dd>{t(`student.weekdays.long.${open.weekday}`)} · {hm(todayKey, open.start)} – {hm(todayKey, open.end)}</dd>
                    <dt>{t('student.timetable.kindLabel')}</dt><dd>{t(`student.timetable.kind.${open.kind}`)}</dd>
                    <dt>{t('student.exams.room')}</dt><dd dir="ltr" className="st-ltr-cell">{open.room}</dd>
                    <dt>{t('student.course.instructors')}</dt><dd>{course(open.courseId).instructors.map((i) => i.displayName).join(t('student.common.listSep'))}</dd>
                    {conflictIds.has(open.id) && <><dt>{t('student.timetable.conflict')}</dt><dd>{conflicts.filter(([a, b]) => a.id === open.id || b.id === open.id).map(([a, b]) => course((a.id === open.id ? b : a).courseId).name).join(t('student.common.listSep'))}</dd></>}
                  </dl>
                )}
              </Modal>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
