import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Segmented } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, localeTag, otherCalendar } from '../../../src/lib/format';
import { noonOf, weekdayOfKey } from '../../../src/lib/tz';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { isIsoDate } from '../courses/model';
import { useAcademic } from '../courses/AcademicProvider';
import type { AcademicData } from '../courses/api';
import { byLocalDay, calendarRange, lectureNumbers, type CalView } from './model';
import { CourseDot, L, formatClock, useLectureName, useWeekStart } from './parts';

const K = 'product.student.calendar';

/**
 * Unified calendar (plan §4). 3B-1: the lectures; tasks, exams and personal events join in 3B-2.
 * Month / week / day; the Gregorian grid with the Hijri day shown alongside when the student asks
 * for it (D-25: Hijri for display only). Each event opens its lecture.
 * Routes: #app/calendar[/month/YYYY-MM | /week/YYYY-MM-DD | /day/YYYY-MM-DD]
 */
export function CalendarPage({ rest, data }: { rest: string[]; data: AcademicData }) {
  const { t, fmt, settings } = useApp();
  const { today } = useAcademic();
  const weekStart = useWeekStart();
  const name = useLectureName();
  const tz = settings.timeZone;
  const view: CalView = rest[0] === 'week' ? 'week' : rest[0] === 'day' ? 'day' : 'month';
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
  const archived = new Set(data.courses.filter((c) => c.archivedAt).map((c) => c.id));
  const grouped = byLocalDay(data.lectures.filter((l) => !archived.has(l.courseId)), tz);
  const numbers = lectureNumbers(data.lectures);
  const course = (id: string) => data.courses.find((c) => c.id === id);
  const total = days.reduce((s, k) => s + (inMonth(k) ? grouped.get(k)?.length ?? 0 : 0), 0);

  return (
    <>
      <PageHeader title={t('student.nav.calendar')} description={t(`${K}.desc`)} />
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
      <ul className="st-cal-legend st-small" aria-label={t('student.calendar.legend')}>
        <li><Icon name="layers" size={14} /> {t('student.calendar.kind.lecture')}</li>
        <li className="ps-muted-legend">{t(`${K}.later`)}</li>
      </ul>
      <p className="visually-hidden" role="status">{t(`${K}.count`, { n: formatNumber(total, fmt) })}</p>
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
                {shown.map((l) => {
                  const c = course(l.courseId);
                  const label = name(l, numbers.get(l.id));
                  return (
                    <li key={l.id} className={`st-cal__ev is-lecture st-tone--${c?.color ?? 'neutral'} ${l.cancelledAt ? 'is-cancelled' : ''}`} data-kind="lecture" data-event={l.id}>
                      <a href={appHref('lectures', l.id)}>
                        <Icon name="layers" size={12} />
                        <span className="num">{formatClock(l.startsAt, fmt)}</span>
                        <span className="st-cal__evt">{full ? `${c?.name ?? ''} · ${label}` : c?.name ?? label}</span>
                        <span className="visually-hidden"> — {t('student.calendar.kind.lecture')}{full ? '' : ` · ${label}`}{l.cancelledAt ? ` · ${t(`${L}.cancelled`)}` : ''}</span>
                      </a>
                      {full && <span className="st-small pc-badges"><CourseDot c={c} />{l.cancelledAt && <Badge tone="danger">{t(`${L}.cancelled`)}</Badge>}</span>}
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
    </>
  );
}
