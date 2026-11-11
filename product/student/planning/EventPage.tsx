import { useState } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card } from '../../../src/components/ui';
import { EmptyState, PlannedNotice } from '../../../src/components/states';
import { Icon } from '../../../src/components/icons/Icon';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { updateEvent, type AcademicData, type CalEvent } from '../courses/api';
import { formatClock, formatWhen } from '../schedule/parts';
import { DeleteItem, EventForm, PE, formatShortDay, useRuleSummary } from './parts';
import { dayKey } from '../../../src/lib/tz';

function Crumbs({ here }: { here: string }) {
  const { t } = useApp();
  return (
    <nav aria-label={t('student.common.breadcrumb')} className="st-crumbs">
      <a href={appHref('calendar')}>{t('student.nav.calendar')}</a> <Icon name="chevronNext" size={14} /> <span aria-current="page">{here}</span>
    </nav>
  );
}

/** When an event is: "Sat 24 Oct (all day)", a range of days, or a start–end time. */
export function useEventWhen() {
  const { t, fmt } = useApp();
  return (x: CalEvent) => {
    if (x.allDay) {
      const first = formatShortDay(x.startsAt, fmt, x.timeZone);
      const last = formatShortDay(new Date(new Date(x.endsAt).getTime() - 1).toISOString(), fmt, x.timeZone);
      return first === last ? `${first} · ${t(`${PE}.allDay`)}` : `${t(`${PE}.range`, { from: first, to: last })} · ${t(`${PE}.allDay`)}`;
    }
    const sameDay = formatShortDay(x.startsAt, fmt) === formatShortDay(x.endsAt, fmt);
    return sameDay ? `${formatWhen(x.startsAt, fmt)} – ${formatClock(x.endsAt, fmt)}` : t(`${PE}.range`, { from: formatWhen(x.startsAt, fmt), to: formatWhen(x.endsAt, fmt) });
  };
}

/** #app/calendar/event/:id — a personal event or milestone. */
export function EventDetail({ id, data }: { id: string; data: AcademicData }) {
  const { t, settings } = useApp();
  const { act, writeReason } = useAcademic();
  const when = useEventWhen();
  const summary = useRuleSummary();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const x = data.events.find((k) => k.id === id);
  if (!x) {
    return (
      <div className="st-page" data-page="event">
        <Crumbs here={t(`${PE}.detail.notFound`)} />
        <PageHeader title={t(`${PE}.detail.notFound`)} />
        <EmptyState icon="calendar" title={t(`${PE}.detail.notFoundDesc`)}
          action={<a className="ui-btn ui-btn--primary ui-btn-link" href={appHref('calendar')}><span className="ui-btn__label">{t(`${PE}.detail.back`)}</span></a>} />
      </div>
    );
  }
  const series = x.seriesId ? data.series.find((s) => s.id === x.seriesId) : undefined;
  const cancel = (on: boolean) => act(() => updateEvent(x.id, { cancelledAt: on ? new Date().toISOString() : null }), t(on ? `${PE}.toast.cancelled` : `${PE}.toast.restored`));
  const day = dayKey(new Date(x.startsAt), x.allDay ? x.timeZone : settings.timeZone);
  return (
    <div data-event-page={x.id}>
      <Crumbs here={x.title} />
      <PageHeader title={x.title}
        badge={<span className="pc-badges"><Badge tone={x.kind === 'milestone' ? 'gold' : 'brand'}>{t(`${PE}.kind.${x.kind}`)}</Badge>{x.cancelledAt && <Badge tone="danger">{t(`${PE}.cancelled`)}</Badge>}</span>}
        description={when(x)}
        actions={<div className="pc-actions">
          <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing(true)} data-testid="edit-event">{t(`${PE}.detail.edit`)}</Button>
          <Button icon={x.cancelledAt ? 'play' : 'x'} disabledReason={writeReason} onClick={() => { void cancel(!x.cancelledAt); }} data-testid="cancel-event">{t(x.cancelledAt ? `${PE}.detail.restore` : `${PE}.detail.cancel`)}</Button>
          <Button icon="trash" variant="danger" disabledReason={writeReason} onClick={() => setDeleting(true)} data-testid="delete-event">{t(`${PE}.detail.delete`)}</Button>
        </div>} />
      {x.cancelledAt && <p className="pc-banner" role="note">{t(`${PE}.detail.cancelledNote`)}</p>}
      <div className="st-grid">
        <Card title={t(`${PE}.detail.info`)} headingLevel={2}>
          <dl className="st-dl" data-testid="event-info">
            <dt>{t(`${PE}.detail.kind`)}</dt><dd>{t(`${PE}.kind.${x.kind}`)}</dd>
            <dt>{t(`${PE}.detail.when`)}</dt><dd data-testid="event-when">{when(x)}</dd>
            <dt>{t(`${PE}.detail.location`)}</dt><dd>{x.location ? <bdi>{x.location}</bdi> : t(`${PE}.detail.none`)}</dd>
            {series && <><dt>{t(`${PE}.detail.series`)}</dt><dd data-testid="event-series">{summary(series)}{x.detached && <p className="st-small st-muted">{t(`${PE}.detail.detachedNote`)}</p>}</dd></>}
            <dt>{t(`${PE}.detail.notes`)}</dt><dd className="pc-pre">{x.notes || <span className="st-muted">{t(`${PE}.detail.noNotes`)}</span>}</dd>
          </dl>
          <p><a href={appHref('calendar', 'week', day)} className="st-link-sm">{t(`${PE}.detail.back`)}</a></p>
        </Card>
        <Card title={t(`${PE}.detail.later`)} headingLevel={2}>
          <div data-testid="event-locked"><PlannedNotice title={t('product.student.courses.detail.plannedTitle', { n: '8' })} description={t(`${PE}.detail.reminders`)} /></div>
        </Card>
      </div>
      <EventForm open={editing} onClose={() => setEditing(false)} data={data} event={x} />
      <DeleteItem open={deleting} onClose={() => setDeleting(false)} kind="event" item={x} data={data} onDone={() => { window.location.hash = appHref('calendar'); }}
        onSoftInstead={x.cancelledAt ? undefined : () => { void cancel(true); }} softLabel={t(`${PE}.delete.cancelInstead`)} />
    </div>
  );
}
