import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useSpace } from '../space/SpaceProvider';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Checkbox, Segmented } from '../../../src/components/ui';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, localeTag, otherCalendar } from '../../../src/lib/format';
import { noonOf, weekdayOfKey } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { isIsoDate } from '../courses/model';
import { useAcademic } from '../courses/AcademicProvider';
import type { AcademicData } from '../courses/api';
import { calendarRange, lectureNumbers, type CalView } from './model';
import { L, formatClock, useLectureName, useWeekStart } from './parts';
import { CAL_KINDS, calendarItems, type CalItem, type CalKind } from '../planning/model';
import { EventForm } from '../planning/parts';
import { EventDetail } from '../planning/EventPage';
import { F, useDuration } from '../focus/parts';
import { P as PL, useItemLabel, useMinutes } from '../planner/parts';

const K = 'product.student.calendar';
const ICON: Record<CalKind, IconName> = { lecture: 'layers', task: 'tasks', exam: 'flag', event: 'calendar', milestone: 'star', study: 'clock', plan: 'map' };

/**
 * Unified calendar (plan §4): lectures (3B-1), tasks with a due date, exams, personal events and
 * milestones (3B-2). Month / week / day; the Gregorian grid with the Hijri day shown alongside
 * when the student asks for it (D-25: Hijri for display only). Each item opens its own page.
 * Routes: #app/calendar[/month/YYYY-MM | /week/YYYY-MM-DD | /day/YYYY-MM-DD | /event/:id]
 */
export function CalendarPage({ rest, data }: { rest: string[]; data: AcademicData }) {
  if (rest[0] === 'event' && rest[1]) return <EventDetail id={rest[1]} data={data} />;
  return <CalendarGrid rest={rest} data={data} />;
}

function CalendarGrid({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today, writeReason } = useAcademic();
  const weekStart = useWeekStart();
  const name = useLectureName();
  const dur = useDuration();
  const mins = useMinutes();
  const itemLabel = useItemLabel(data);
  const [kinds, setKinds] = useState<Set<CalKind>>(() => new Set(CAL_KINDS));
  const [adding, setAdding] = useState(false);
  const tz = settings.timeZone;
  const { space } = useSpace();
  // Phase 8C: the plain #app/calendar opens on her default view.
  const view: CalView = rest[0] === 'week' ? 'week' : rest[0] === 'day' ? 'day' : rest[0] ? 'month' : space.calendarView;
  const raw = rest[1] ?? '';
  const anchor = isIsoDate(raw) ? raw : /^\d{4}-\d{2}$/.test(raw) && isIsoDate(`${raw}-01`) ? `${raw}-01` : today;
  const { days, prev, next } = calendarRange(view, anchor, weekStart);
  const hijriOn = settings.calendar === 'islamic-umalqura' || settings.showSecondaryCalendar;
  const secondCal = otherCalendar(settings.calendar);
  const dayNum = (k: string, cal: string) => new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, cal as never), { day: 'numeric', timeZone: tz }).format(noonOf(k, tz));
  const href = (v: CalView, k: string) => appHref('calendar', v, v === 'month' ? k.slice(0, 7) : k);

  let title: string;
  if (view === 'day') title = formatDate(noonOf(anchor, tz), fmt) + (settings.showSecondaryCalendar ? ` · ${formatDate(noonOf(anchor, tz), { ...fmt, calendar: secondCal })}` : '');
  else if (view === 'week') title = `${formatDate(noonOf(days[0], tz), fmt, 'short')} – ${formatDate(noonOf(days[6], tz), fmt, 'short')}`;
  else {
    const first = `${anchor.slice(0, 7)}-01`;
    const last = [...days].reverse().find((k) => k.slice(0, 7) === anchor.slice(0, 7)) ?? first;
    const g = new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, 'gregory'), { month: 'long', year: 'numeric', timeZone: tz }).format(noonOf(first, tz));
    const h = (k: string) => new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, 'islamic-umalqura'), { month: 'long', year: 'numeric', timeZone: tz }).format(noonOf(k, tz));
    const hr = h(first) === h(last) ? h(first) : `${h(first)} – ${h(last)}`;
    title = settings.calendar === 'islamic-umalqura' ? `${hr} (${g})` : hijriOn ? `${g} · ${hr}` : g;
  }
  const inMonth = (k: string) => view !== 'month' || k.slice(0, 7) === anchor.slice(0, 7);
  const numbers = lectureNumbers(data.lectures);
  const grouped = calendarItems(data, tz, (l) => name(l, numbers.get(l.id)), {
    lecture: (id) => appHref('lectures', id), task: (id) => appHref('tasks', id), exam: (id) => appHref('exams', id), event: (id) => appHref('calendar', 'event', id),
    study: (id) => appHref('focus', 'session', id), plan: (day) => appHref('planner', 'week', day),
  }, kinds, (i) => itemLabel.title(i));
  const total = days.reduce((s, k) => s + (inMonth(k) ? grouped.get(k)?.length ?? 0 : 0), 0);
  const kindLabel = (k: CalKind) => (k === 'event' || k === 'milestone' || k === 'study' || k === 'plan' ? t(`${K}.kind.${k}`) : t(`student.calendar.kind.${k}`));
  // Phase 4A: a study session shows its course and its actual time
  const itemTitle = (it: CalItem) => (it.kind === 'study'
    ? (it.title ? t(`${F}.cal.titleCourse`, { course: it.title, v: dur(it.seconds ?? 0) }) : t(`${F}.cal.title`, { v: dur(it.seconds ?? 0) }))
    // Phase 4B: a plan item shows what it is about and its planned minutes
    : it.kind === 'plan' ? t(`${PL}.cal.title`, { title: it.title, v: mins(it.minutes ?? 0) }) : it.title);
  const toggle = (k: CalKind, on: boolean) => setKinds((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; });

  return (
    <>
      <PageHeader title={t('student.nav.calendar')} description={t(`${K}.descAll`)}
        actions={<Button icon="plus" variant="primary" disabledReason={writeReason} onClick={() => setAdding(true)} data-testid="add-event">{t('product.student.events.add')}</Button>} />
      <div className="st-cal-bar">
        <Segmented legend={t('student.calendar.view')} name="cal-view" value={view} onChange={(v) => { window.location.hash = href(v as CalView, anchor); }}
          options={[{ value: 'month', label: t('student.calendar.month') }, { value: 'week', label: t('student.calendar.week') }, { value: 'day', label: t('student.calendar.day') }]} />
        <div className="st-cal-nav">
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={href(view, prev)} aria-label={t('student.calendar.prev')} data-testid="cal-prev"><Icon name="chevronBack" size={16} /></a>
          <h2 className="st-cal-title" aria-live="polite" data-testid="cal-title">{title}</h2>
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={href(view, next)} aria-label={t('student.calendar.next')} data-testid="cal-next"><Icon name="chevronNext" size={16} /></a>
          <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={href(view, today)}><span className="ui-btn__label">{t('student.calendar.today')}</span></a>
        </div>
      </div>
      <fieldset className="st-cal-legend pp-cal-kinds st-small" data-testid="cal-kinds">
        <legend className="visually-hidden">{t(`${K}.show`)}</legend>
        {CAL_KINDS.map((k) => (
          <span key={k} className={`pp-kind pp-kind--${k}`}>
            <Icon name={ICON[k]} size={14} />
            <Checkbox name={`cal-kind-${k}`} label={kindLabel(k)} checked={kinds.has(k)} onChange={(e: ChangeEvent<HTMLInputElement>) => toggle(k, e.target.checked)} />
          </span>
        ))}
      </fieldset>
      <p className="visually-hidden" role="status">{t(`${K}.countAll`, { n: formatNumber(total, fmt) })}</p>
      <div className={`st-cal st-cal--${view}`} data-testid="calendar" data-view={view}>
        {view !== 'day' && days.slice(0, 7).map((k) => <div key={`h-${k}`} className="st-cal__wd" aria-hidden="true">{t(`student.weekdays.short.${weekdayOfKey(k)}`)}</div>)}
        {days.map((k) => {
          const list = grouped.get(k) ?? [];
          const shown = view === 'month' ? list.slice(0, 3) : list;
          const full = view !== 'month';
          return (
            <section key={k} className={`st-cal__day ${k === today ? 'is-today' : ''} ${inMonth(k) ? '' : 'is-out'}`} data-day={k}
              aria-label={`${formatDate(noonOf(k, tz), fmt)}${k === today ? ` — ${t('student.when.today')}` : ''}`}>
              <p className="st-cal__num">
                <a href={appHref('calendar', 'day', k)} className="st-cal__daylink" aria-label={t('student.calendar.openDay', { date: formatDate(noonOf(k, tz), fmt) })}>{dayNum(k, settings.calendar)}</a>
                {hijriOn && <span className="st-cal__alt">{dayNum(k, secondCal)}</span>}
                {view === 'week' && <span className="st-cal__wdn">{t(`student.weekdays.short.${weekdayOfKey(k)}`)}</span>}
              </p>
              <ul className="st-cal__events">
                {shown.map((it) => {
                  const c = it.courseId ? data.courses.find((x) => x.id === it.courseId) : undefined;
                  const tone = c?.color ?? (it.kind === 'milestone' ? 'gold' : 'neutral');
                  const when = it.kind === 'plan' ? t(`${PL}.cal.when`) : it.allDay ? t(`${K}.allDay`) : formatClock(it.startsAt, fmt);
                  const short = it.kind === 'lecture' && !full ? c?.name ?? it.title : itemTitle(it);
                  return (
                    <li key={`${it.kind}-${it.id}`} className={`st-cal__ev is-${it.kind} st-tone--${tone} ${it.cancelled ? 'is-cancelled' : ''} ${it.done ? 'is-done' : ''}`} data-kind={it.kind} data-event={it.id}>
                      <a href={it.href}>
                        <Icon name={ICON[it.kind]} size={12} />
                        <span className="num">{when}</span>
                        <span className="st-cal__evt">{short}</span>
                        <span className="visually-hidden"> — {kindLabel(it.kind)}{full ? '' : ` · ${itemTitle(it)}`}{it.cancelled ? ` · ${t(`${L}.cancelled`)}` : ''}{it.done ? ` · ${t(`${K}.done`)}` : ''}</span>
                      </a>
                      {full && (it.cancelled || it.done) && <span className="st-small pc-badges">{it.cancelled && <Badge tone="danger">{t(`${L}.cancelled`)}</Badge>}{it.done && <Badge tone="success">{t(`${K}.done`)}</Badge>}</span>}
                    </li>
                  );
                })}
              </ul>
              {list.length > shown.length && (
                <a className="st-cal__more st-small" href={appHref('calendar', 'day', k)}>{t('student.calendar.more', { n: formatNumber(list.length - shown.length, fmt) })}</a>
              )}
              {full && list.length === 0 && <Badge>{t('student.calendar.free')}</Badge>}
            </section>
          );
        })}
      </div>
      <EventForm open={adding} onClose={() => setAdding(false)} data={data} initialDate={view === 'day' ? anchor : undefined} />
    </>
  );
}
