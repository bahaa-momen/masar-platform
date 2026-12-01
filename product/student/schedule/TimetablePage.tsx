import { useEffect, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import { AskBar, cameraHref } from '../assistant/AskBar';
import type { ChangeEvent, CSSProperties } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Modal, RadioGroup, Segmented, Select } from '../../../src/components/ui';
import { AccountStatusBanner, EmptyState } from '../../../src/components/states';
import { formatNumber } from '../../../src/lib/format';
import { useNow } from '../../../src/lib/useNow';
import { addDaysKey, startOfWeekKey, weekdayOfKey } from '../../../src/lib/tz';
import { lanes } from '../../../src/lib/conflicts';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { createLectures, type AcademicData, type TimetableEntry } from '../courses/api';
import { defaultSemesterId } from '../courses/model';
import { formatDay } from '../courses/parts';
import { activeCourse, gridHours, lecturesFor, minutesOf, semesterSlots, timetableConflicts, upcomingOf } from './model';
import { CourseDot, DeleteEntry, EntryForm, S, T, formatWall, useWeekStart } from './parts';
import { DeliveryBadge, EntryLink } from './online';

const SLOT = 30;

/** Q-7: lectures still missing for a slot (e.g. the student chose "none" first, or the semester grew). */
function GenerateDialog({ entry, data, onClose }: { entry: TimetableEntry | null; data: AcademicData; onClose: () => void }) {
  const { t, fmt } = useApp();
  const { act, writeReason, today } = useAcademic();
  const [from, setFrom] = useState<'semester' | 'today'>('today');
  const [busy, setBusy] = useState(false);
  if (!entry) return null;
  const course = data.courses.find((c) => c.id === entry.courseId);
  const semester = data.semesters.find((s) => s.id === course?.semesterId);
  if (!semester) return null;
  const all = lecturesFor(entry, semester, data.lectures);
  const fromToday = lecturesFor(entry, semester, data.lectures, today);
  const list = from === 'today' ? fromToday : all;
  const n = (x: number) => formatNumber(x, fmt);
  return (
    <Modal open onClose={onClose} title={t(`${T}.gen.title`)}
      footer={<>
        <Button onClick={onClose}>{t(`${T}.form.cancel`)}</Button>
        <Button variant="primary" loading={busy} disabledReason={writeReason ?? (list.length ? undefined : t(`${T}.gen.nothing`))} data-testid="confirm-generate"
          onClick={async () => { setBusy(true); const code = await act(() => createLectures(list), t(`${T}.gen.done`, { n: n(list.length) })); setBusy(false); if (!code) onClose(); }}>
          {t(`${T}.gen.action`, { n: n(list.length) })}
        </Button>
      </>}>
      <div className="st-stack" data-testid="generate-dialog">
        <p>{t(`${T}.gen.desc`, { from: formatDay(semester.startsOn, fmt), to: formatDay(semester.endsOn, fmt) })}</p>
        <RadioGroup legend={t(`${T}.form.genLegend`)} name="gen-from" value={from} inline={false} onChange={(v) => setFrom(v as 'semester' | 'today')}
          options={[{ value: 'semester', label: t(`${T}.gen.fromSemester`, { n: n(all.length) }) }, { value: 'today', label: t(`${T}.gen.fromToday`, { n: n(fromToday.length) }) }]} />
        <p className="ui-field__hint">{t(`${T}.gen.hint`)}</p>
      </div>
    </Modal>
  );
}

function SlotDetails({ entry, data, now, onClose, onEdit, onDelete, onGenerate }: {
  entry: TimetableEntry | null; data: AcademicData; now: Date; onClose: () => void; onEdit: () => void; onDelete: () => void; onGenerate: () => void;
}) {
  const { t, fmt } = useApp();
  const { writeReason, today } = useAcademic();
  if (!entry) return null;
  const c = data.courses.find((k) => k.id === entry.courseId);
  const semester = data.semesters.find((s) => s.id === c?.semesterId);
  const total = data.lectures.filter((l) => l.entryId === entry.id).length;
  const upcoming = upcomingOf(entry.id, data.lectures, now).length;
  const missing = semester ? lecturesFor(entry, semester, data.lectures).length : 0;
  const missingAhead = semester ? lecturesFor(entry, semester, data.lectures, today).length : 0;
  const n = (x: number) => formatNumber(x, fmt);
  return (
    <Modal open onClose={onClose} title={c?.name ?? t(`${S}.unknownCourse`)}
      footer={<>
        <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('courses', entry.courseId, 'lectures')} onClick={onClose}><span className="ui-btn__label">{t(`${T}.details.openCourse`)}</span></a>
        <Button icon="edit" disabledReason={writeReason} onClick={onEdit} data-testid="edit-entry">{t(`${T}.details.edit`)}</Button>
        <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={onDelete} data-testid="delete-entry">{t(`${T}.details.delete`)}</Button>
      </>}>
      <div className="st-stack" data-testid="slot-details" data-entry={entry.id}>
        <dl className="st-dl">
          <dt>{t('student.timetable.when')}</dt><dd>{t(`student.weekdays.long.${entry.weekday}`)} · <bdi>{formatWall(entry.startTime, fmt)}</bdi> – <bdi>{formatWall(entry.endTime, fmt)}</bdi></dd>
          <dt>{t('student.timetable.kindLabel')}</dt><dd>{t(`student.timetable.kind.${entry.kind}`)}</dd>
          <dt>{t('product.student.schedule.online.label')}</dt><dd data-testid="slot-delivery" data-delivery={entry.delivery}>{t(`product.student.schedule.online.delivery.${entry.delivery}`)}</dd>
          <dt>{t(`${T}.form.room`)}</dt><dd>{entry.room ? <bdi dir="ltr">{entry.room}</bdi> : t(`${T}.details.none`)}</dd>
          <dt>{t(`${T}.form.section`)}</dt><dd>{entry.section || t(`${T}.details.none`)}</dd>
          <dt>{t(`${T}.details.zone`)}</dt><dd>{t(`${S}.zones.${entry.timeZone}`)}</dd>
          <dt>{t(`${T}.details.lectures`)}</dt><dd data-testid="slot-lecture-count">{t(`${T}.details.lectureCount`, { n: n(total), up: n(upcoming) })}</dd>
          {entry.notes && <><dt>{t(`${T}.form.notes`)}</dt><dd className="pc-pre">{entry.notes}</dd></>}
        </dl>
        {entry.delivery !== 'in_person' && (entry.meetingUrl
          ? <div className="pc-actions"><EntryLink e={entry} /><bdi dir="ltr" className="st-small st-muted ps-url">{entry.meetingUrl}</bdi></div>
          : <p className="st-small st-muted">{t('product.student.schedule.online.noLink')}</p>)}
        {missing > 0 && (
          <div className="ps-box">
            <p className="st-small">{t(`${T}.details.missing`, { n: n(missing), ahead: n(missingAhead) })}</p>
            <div><Button size="sm" icon="plus" disabledReason={writeReason} onClick={onGenerate} data-testid="generate-lectures">{t(`${T}.details.generate`)}</Button></div>
          </div>
        )}
        <a href={appHref('lectures')} className="st-small" onClick={onClose}>{t(`${T}.details.toLectures`)}</a>
      </div>
    </Modal>
  );
}

function Grid({ slots, data, days, today, conflictIds, onOpen }: { slots: TimetableEntry[]; data: AcademicData; days: string[]; today: string; conflictIds: Set<string>; onOpen: (e: TimetableEntry) => void }) {
  const { t, fmt } = useApp();
  const { from, to } = gridHours(slots);
  const rows = (to - from) / SLOT;
  const lane = lanes(slots.map((e) => ({ id: e.id, weekday: e.weekday, start: e.startTime, end: e.endTime })));
  const course = (id: string) => data.courses.find((c) => c.id === id);
  return (
    <div className="st-tt" style={{ '--rows': rows } as CSSProperties} data-testid="tt-grid" role="group" aria-label={t(`${T}.gridLabel`)}>
      <div className="st-tt__corner" aria-hidden="true" />
      {days.map((k, i) => (
        <div key={k} className={`st-tt__day ${weekdayOfKey(k) === weekdayOfKey(today) ? 'is-today' : ''}`} style={{ gridColumn: i + 2, gridRow: 1 }}>
          <span className="st-tt__dname">{t(`student.weekdays.short.${weekdayOfKey(k)}`)}</span>
        </div>
      ))}
      {Array.from({ length: rows / 2 }, (_, i) => (
        <div key={i} className="st-tt__hour st-small st-muted" style={{ gridColumn: 1, gridRow: `${2 + i * 2} / span 2` }} aria-hidden="true">
          {formatWall(`${String(from / 60 + i).padStart(2, '0')}:00`, fmt)}
        </div>
      ))}
      {days.map((k, i) => <div key={`bg-${k}`} className={`st-tt__col ${weekdayOfKey(k) === weekdayOfKey(today) ? 'is-today' : ''}`} style={{ gridColumn: i + 2, gridRow: `2 / span ${rows}` }} aria-hidden="true" />)}
      {slots.map((e) => {
        const col = days.findIndex((k) => weekdayOfKey(k) === e.weekday);
        const r0 = (minutesOf(e.startTime) - from) / SLOT; const r1 = (minutesOf(e.endTime) - from) / SLOT;
        const c = course(e.courseId);
        const l = lane.get(e.id) ?? { lane: 0, of: 1 };
        const extra = [t(`student.timetable.kind.${e.kind}`), t(`student.weekdays.long.${e.weekday}`), conflictIds.has(e.id) ? t('student.timetable.conflict') : ''].filter(Boolean).join(t('student.common.listSep'));
        return (
          <button key={e.id} type="button" data-entry={e.id}
            className={`st-tt__slot st-tone--${c?.color ?? 'neutral'} ${conflictIds.has(e.id) ? 'has-conflict' : ''}`}
            style={{ gridColumn: col + 2, gridRow: `${2 + Math.floor(r0)} / ${2 + Math.ceil(r1)}`, '--lane': l.lane, '--lanes': l.of } as CSSProperties}
            onClick={() => onOpen(e)}>
            <span className="st-tt__name">{c?.name}</span>
            <span className="st-small num st-tt__time"><bdi>{formatWall(e.startTime, fmt)}</bdi><span className="st-tt__end"> – <bdi>{formatWall(e.endTime, fmt)}</bdi></span></span>
            {e.room && <span className="st-small" dir="ltr">{e.room}</span>}
            {e.delivery !== 'in_person' && <span className="st-tt__online" data-testid="slot-online">{t(`product.student.schedule.online.badge.${e.delivery}`)}</span>}
            {/* Read after the visible text (the accessible name contains what is shown). */}
            <span className="visually-hidden">{`${t('student.common.listSep')}${extra}`}</span>
          </button>
        );
      })}
    </div>
  );
}

export function TimetablePage({ data }: { data: AcademicData }) {
  const { t, fmt } = useApp();
  const { today, writeReason } = useAcademic();
  const now = useNow(60000);
  const weekStart = useWeekStart();
  const [semesterId, setSemesterId] = useState<string>(() => defaultSemesterId(data.semesters, today) ?? '');
  const [view, setView] = useState<'grid' | 'day'>('grid');
  const [day, setDay] = useState<string>(String(weekdayOfKey(today)));
  const [form, setForm] = useState<{ open: boolean; entry?: TimetableEntry }>({ open: false });
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<TimetableEntry | null>(null);
  const [generating, setGenerating] = useState<TimetableEntry | null>(null);

  useEffect(() => {
    if (!data.semesters.some((s) => s.id === semesterId)) setSemesterId(defaultSemesterId(data.semesters, today) ?? '');
  }, [data.semesters, semesterId, today]);

  const weekStartKey = startOfWeekKey(today, weekStart);
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(weekStartKey, i));
  const slots = semesterId ? semesterSlots(data.timetable, data.courses, semesterId) : [];
  const conflicts = timetableConflicts(slots);
  const conflictIds = new Set(conflicts.flatMap(([a, b]) => [a.id, b.id]));
  const courseName = (id: string) => data.courses.find((c) => c.id === id)?.name ?? '';
  const active = data.courses.filter((c) => c.semesterId === semesterId && activeCourse(c));
  const addReason = writeReason ?? (!data.semesters.length ? t(`${T}.needSemester`) : !active.length ? t(`${T}.needCourse`) : undefined);
  const opened = openId ? data.timetable.find((e) => e.id === openId) ?? null : null;
  const n = (x: number) => formatNumber(x, fmt);

  const header = (
    <PageHeader title={t('student.nav.timetable')} description={<>{t(`${T}.desc`)} <HelpLink topic="timetable" /></>}
      actions={<div className="pc-actions">
        <a className="ui-btn ui-btn--secondary ui-btn-link" href={appHref('calendar', 'week', today)}><span className="ui-btn__label">{t('student.timetable.toCalendar')}</span></a>
        <Button variant="primary" icon="plus" disabledReason={addReason} onClick={() => setForm({ open: true })} data-testid="add-entry">{t(`${T}.add`)}</Button>
      </div>} />
  );
  if (!data.semesters.length) {
    return <>{header}<EmptyState icon="calendar" title={t(`${T}.noSemester.title`)} description={t(`${T}.noSemester.desc`)}
      action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses')}><span className="ui-btn__label">{t(`${T}.toCourses`)}</span></a>} /></>;
  }
  const dayList = slots.filter((e) => String(e.weekday) === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
  return (
    <>
      {header}
      {/* 14E: the timetable from a photo (a preview she approves) */}
      <AskBar testid="tt-askbar" items={[{ key: 'photo', icon: '📷', label: t('product.student.assistant.bar.timetablePhoto'), href: cameraHref('timetable') }]} />
      <div className="st-filters">
        <Select name="tt-semester" label={t(`${T}.semester`)} value={semesterId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSemesterId(e.target.value)}
          options={data.semesters.map((s) => ({ value: s.id, label: s.isCurrent ? t('product.student.courses.filters.currentMark', { name: s.name }) : s.name }))} />
        {slots.length > 0 && (
          <Segmented legend={t('student.timetable.view')} name="tt-view" value={view} onChange={(v) => setView(v as 'grid' | 'day')}
            options={[{ value: 'grid', label: t(`${T}.viewWeek`) }, { value: 'day', label: t(`${T}.viewDay`) }]} />
        )}
      </div>
      {conflicts.length > 0 && (
        <div data-testid="tt-conflicts">
          <AccountStatusBanner kind="expiring" title={t('student.timetable.conflictsTitle', { n: n(conflicts.length) })}
            description={<><ul className="st-plain">{conflicts.map(([a, b]) => {
              const from = minutesOf(a.startTime) > minutesOf(b.startTime) ? a.startTime : b.startTime;
              const to = minutesOf(a.endTime) < minutesOf(b.endTime) ? a.endTime : b.endTime;
              return <li key={`${a.id}-${b.id}`}>{t('student.timetable.conflictLine', { day: t(`student.weekdays.long.${a.weekday}`), a: courseName(a.courseId), b: courseName(b.courseId), from: formatWall(from, fmt), to: formatWall(to, fmt) })}</li>;
            })}</ul><p className="st-small">{t(`${T}.conflictNote`)}</p></>} />
        </div>
      )}
      {!active.length ? (
        <EmptyState icon="book" title={t(`${T}.noCourses.title`)} description={t(`${T}.noCourses.desc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('courses')}><span className="ui-btn__label">{t(`${T}.toCourses`)}</span></a>} />
      ) : !slots.length ? (
        <EmptyState icon="grid" title={t(`${T}.empty.title`)} description={t(`${T}.empty.desc`)}
          action={<Button variant="primary" icon="plus" disabledReason={addReason} onClick={() => setForm({ open: true })}>{t(`${T}.add`)}</Button>} />
      ) : (
        <>
          <p className="visually-hidden" role="status">{t(`${T}.count`, { n: n(slots.length) })}</p>
          {view === 'grid' ? <Grid slots={slots} data={data} days={days} today={today} conflictIds={conflictIds} onOpen={(e) => setOpenId(e.id)} /> : (
            <section className="st-stack" aria-label={t(`${T}.viewDay`)} data-testid="tt-day">
              <Segmented legend={t('student.timetable.pickDay')} name="tt-day" value={day} onChange={setDay}
                options={days.map((k) => ({ value: String(weekdayOfKey(k)), label: t(`student.weekdays.short.${weekdayOfKey(k)}`) }))} />
              <h2 className="st-section__title">{t(`student.weekdays.long.${day}`)}</h2>
              {dayList.length === 0 ? <p className="st-muted st-small">{t(`${T}.freeDay`)}</p> : (
                <ul className="st-list">{dayList.map((e) => (
                  <li key={e.id} className="st-list__row" data-day-entry={e.id}>
                    <span className="num st-small"><bdi>{formatWall(e.startTime, fmt)}</bdi> – <bdi>{formatWall(e.endTime, fmt)}</bdi></span>
                    <button type="button" className="st-linkbtn st-list__main" onClick={() => setOpenId(e.id)}>
                      <CourseDot c={data.courses.find((c) => c.id === e.courseId)} />
                      <span className="st-small st-muted"> · {t(`student.timetable.kind.${e.kind}`)}{e.room && <> · <bdi dir="ltr">{e.room}</bdi></>}</span>
                    </button>
                    <DeliveryBadge d={e.delivery} />
                    <EntryLink e={e} />
                    {conflictIds.has(e.id) && <Badge tone="danger">{t('student.timetable.conflict')}</Badge>}
                  </li>
                ))}</ul>
              )}
            </section>
          )}
          <p className="st-small st-muted">{t(`${T}.legendNote`)}</p>
        </>
      )}
      {semesterId && <EntryForm open={form.open} onClose={() => setForm({ open: false })} data={data} semesterId={semesterId} entry={form.entry} now={now} />}
      <SlotDetails entry={opened} data={data} now={now} onClose={() => setOpenId(null)}
        onEdit={() => { if (opened) { setOpenId(null); setForm({ open: true, entry: opened }); } }}
        onDelete={() => { if (opened) { setOpenId(null); setDeleting(opened); } }}
        onGenerate={() => { if (opened) { setOpenId(null); setGenerating(opened); } }} />
      <DeleteEntry open={Boolean(deleting)} onClose={() => setDeleting(null)} data={data} entry={deleting} now={now} onDone={() => setDeleting(null)} />
      {generating && <GenerateDialog entry={generating} data={data} onClose={() => setGenerating(null)} />}
    </>
  );
}
