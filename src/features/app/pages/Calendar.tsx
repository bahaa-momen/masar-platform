import { useApp } from '../../../i18n/I18nProvider';
import { Badge, Segmented } from '../../../components/ui';
import { Icon, type IconName } from '../../../components/icons/Icon';
import { useClock } from '../../../lib/clock';
import { addDaysKey, dayKey, daysBetweenKeys, keyOf, noonOf, parseKey, startOfWeekKey, weekdayOfKey } from '../../../lib/tz';
import { formatDate, formatNumber, localeTag, otherCalendar } from '../../../lib/format';
import { CourseTag, PageHeader, QueryView, SampleBadge } from '../common';
import { useStudentPrefs } from '../state';
import { appHref } from '../nav';
import { useStudy, type StudyData } from '../useStudy';
import { timeOf } from '../when';

interface Ev { id: string; at: string; kind: 'lecture' | 'task' | 'exam'; title: string; courseId: string | null; href: string }
const KIND_ICON: Record<Ev['kind'], IconName> = { lecture: 'layers', task: 'tasks', exam: 'flag' };
const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function events(d: StudyData): Ev[] {
  return [
    ...d.lectures.map((l) => ({ id: l.id, at: l.startsAt, kind: 'lecture' as const, title: l.title, courseId: l.courseId, href: appHref('courses', l.courseId, 'lectures') })),
    ...d.tasks.filter((x) => x.status === 'open').map((x) => ({ id: x.id, at: x.dueAt, kind: 'task' as const, title: x.title, courseId: x.courseId, href: appHref('tasks') })),
    ...d.exams.map((x) => ({ id: x.id, at: x.startsAt, kind: 'exam' as const, title: x.title, courseId: x.courseId, href: appHref('exams') })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

/** Unified calendar (FR-CAL): lectures, due tasks and exams. Month grid is Gregorian; Hijri day numbers are shown alongside (implementation note). */
export function CalendarPage({ rest }: { rest: string[] }) {
  const { t, fmt, settings } = useApp();
  const { now } = useClock();
  const { prefs } = useStudentPrefs();
  const q = useStudy();
  const tz = settings.timeZone;
  const today = dayKey(now, tz);
  const view: 'month' | 'week' | 'day' = rest[0] === 'week' ? 'week' : rest[0] === 'day' ? 'day' : 'month';
  const anchor = rest[1] && KEY_RE.test(rest[1]) ? rest[1] : rest[1] && /^\d{4}-\d{2}$/.test(rest[1]) ? `${rest[1]}-01` : today;
  const secondCal = otherCalendar(settings.calendar);
  const hijriOn = settings.calendar === 'islamic-umalqura' || settings.showSecondaryCalendar;
  const dayNum = (k: string, cal: string) => new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, cal as never), { day: 'numeric', timeZone: tz }).format(noonOf(k, tz));

  let days: string[]; let prev: string; let next: string; let title: string;
  if (view === 'day') {
    days = [anchor];
    prev = appHref('calendar', 'day', addDaysKey(anchor, -1)); next = appHref('calendar', 'day', addDaysKey(anchor, 1));
    title = formatDate(noonOf(anchor, tz), fmt) + (settings.showSecondaryCalendar ? ` · ${formatDate(noonOf(anchor, tz), { ...fmt, calendar: secondCal })}` : '');
  } else if (view === 'week') {
    const s = startOfWeekKey(anchor, prefs.weekStart);
    days = Array.from({ length: 7 }, (_, i) => addDaysKey(s, i));
    prev = appHref('calendar', 'week', addDaysKey(s, -7)); next = appHref('calendar', 'week', addDaysKey(s, 7));
    title = `${formatDate(noonOf(days[0], tz), fmt, 'short')} – ${formatDate(noonOf(days[6], tz), fmt, 'short')}`;
  } else {
    const { y, m } = parseKey(anchor);
    const first = keyOf(y, m, 1);
    const s = startOfWeekKey(first, prefs.weekStart);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const last = keyOf(y, m, lastDay);
    const count = Math.ceil((daysBetweenKeys(s, last) + 1) / 7) * 7;
    days = Array.from({ length: count }, (_, i) => addDaysKey(s, i));
    const pm = m === 1 ? keyOf(y - 1, 12, 1) : keyOf(y, m - 1, 1);
    const nm = m === 12 ? keyOf(y + 1, 1, 1) : keyOf(y, m + 1, 1);
    prev = appHref('calendar', 'month', pm.slice(0, 7)); next = appHref('calendar', 'month', nm.slice(0, 7));
    const g = new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, 'gregory'), { month: 'long', year: 'numeric', timeZone: tz }).format(noonOf(first, tz));
    const h = (k: string) => new Intl.DateTimeFormat(localeTag(fmt.lang, fmt.numerals, 'islamic-umalqura'), { month: 'long', year: 'numeric', timeZone: tz }).format(noonOf(k, tz));
    const hr = h(first) === h(last) ? h(first) : `${h(first)} – ${h(last)}`;
    title = settings.calendar === 'islamic-umalqura' ? `${hr} (${g})` : hijriOn ? `${g} · ${hr}` : g;
  }
  const inMonth = (k: string) => view !== 'month' || k.slice(0, 7) === anchor.slice(0, 7);
  const navTo = (v: string) => { window.location.hash = appHref('calendar', v, v === 'month' ? anchor.slice(0, 7) : anchor); };

  return (
    <div className="st-page" data-page="calendar">
      <PageHeader title={t('student.nav.calendar')} badge={<SampleBadge />} description={t('student.calendar.desc')} />
      <div className="st-cal-bar">
        <Segmented legend={t('student.calendar.view')} name="cal-view" value={view} onChange={navTo}
          options={[{ value: 'month', label: t('student.calendar.month') }, { value: 'week', label: t('student.calendar.week') }, { value: 'day', label: t('student.calendar.day') }]} />
        <div className="st-cal-nav">
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={prev} aria-label={t('student.calendar.prev')}><Icon name="chevronBack" size={16} /></a>
          <h2 className="st-cal-title" aria-live="polite" data-testid="cal-title">{title}</h2>
          <a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href={next} aria-label={t('student.calendar.next')}><Icon name="chevronNext" size={16} /></a>
          <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={appHref('calendar', view, view === 'month' ? today.slice(0, 7) : today)}><span className="ui-btn__label">{t('student.calendar.today')}</span></a>
        </div>
      </div>
      <QueryView q={q} label={t('student.nav.calendar')} lines={8}>
        {(d) => {
          const evs = events(d);
          const byDay = new Map<string, Ev[]>();
          for (const e of evs) { const k = dayKey(new Date(e.at), tz); byDay.set(k, [...(byDay.get(k) ?? []), e]); }
          const course = (id: string | null) => d.courses.find((c) => c.id === id);
          return (
            <>
              <ul className="st-cal-legend st-small" aria-label={t('student.calendar.legend')}>
                {(['lecture', 'task', 'exam'] as const).map((k) => <li key={k}><Icon name={KIND_ICON[k]} size={14} /> {t(`student.calendar.kind.${k}`)}</li>)}
              </ul>
              <div className={`st-cal st-cal--${view}`} data-testid="calendar">
                {view !== 'day' && days.slice(0, 7).map((k) => <div key={`h-${k}`} className="st-cal__wd" aria-hidden="true">{t(`student.weekdays.short.${weekdayOfKey(k)}`)}</div>)}
                {days.map((k) => {
                  const list = byDay.get(k) ?? [];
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
                        {shown.map((e) => {
                          const c = course(e.courseId);
                          return (
                            <li key={e.id} className={`st-cal__ev is-${e.kind} st-tone--${c?.tone ?? 'neutral'}`} data-kind={e.kind}>
                              <a href={e.href}>
                                <Icon name={KIND_ICON[e.kind]} size={12} />
                                <span className="num">{timeOf(e.at, fmt)}</span>
                                <span className="st-cal__evt">{full ? e.title : c?.name ?? e.title}</span>
                                <span className="visually-hidden"> — {t(`student.calendar.kind.${e.kind}`)}{c ? `${t('student.common.listSep')}${c.name}` : ''}</span>
                              </a>
                              {full && c && <span className="st-small"><CourseTag name={c.name} tone={c.tone} /></span>}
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
        }}
      </QueryView>
    </div>
  );
}
