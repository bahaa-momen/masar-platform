import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, IconButton, Modal, TextArea, TextField } from '../../../src/components/ui';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, formatNumber, formatTime } from '../../../src/lib/format';
import { appHref } from '../../../src/features/app/nav';
import { cx } from '../../../src/lib/cx';
import type { Reminder, ReminderTarget } from '../courses/api';
import { LectureLinks } from '../schedule/online';
import { useNotify } from './NotifyProvider';
import {
  NOTE_MAX, defaultReminderDraft, draftOfReminder, homeAnnouncements, reminderErrors, reminderInstant, reminderItem, remindersOn, shown, splitReminders, unreadOf,
  type Category, type Notice, type ReminderDraft,
} from './model';
import './notify.css';

import { N, useNoticeText } from './text';

export { N };

export const CATEGORY_ICON: Record<Category, IconName> = {
  tasks: 'tasks', lectures: 'layers', exams: 'flag', review: 'cards', reminders: 'clock', planning: 'map', achievements: 'star',
  subscription: 'ticket', announcements: 'chat', support: 'help',
};

/** The bell of the top bar: a link to the notification page, with the number of unread ones. */
export function NotifyBell() {
  const { t, fmt } = useApp();
  const { unread } = useNotify();
  const label = unread ? t(`${N}.bell.unread`, { n: formatNumber(unread, fmt) }) : t(`${N}.bell.none`);
  return (
    <a href={appHref('notifications')} className="ui-btn ui-btn--ghost ui-icon-btn nt-bell" aria-label={label} title={label} data-testid="notify-bell" data-unread={unread}>
      <Icon name="bell" size={20} />
      {unread > 0 && <span className="nt-bell__count" aria-hidden="true">{formatNumber(Math.min(unread, 99), fmt)}{unread > 99 ? '+' : ''}</span>}
    </a>
  );
}

const when = (iso: string, fmt: Parameters<typeof formatDate>[1]) => `${formatDate(new Date(iso), fmt, 'short')} ${formatTime(new Date(iso), fmt)}`;

/** One notification with its actions (open — which marks it read —, read / unread, hide / show). */
export function NoticeItem({ n, compact = false }: { n: Notice; compact?: boolean }) {
  const { t, fmt } = useApp();
  const { mark, writeReason, now } = useNotify();
  const text = useNoticeText()(n);
  const open = () => { if (!n.read && !writeReason) void mark([n.key], 'read'); };
  const link = n.announcement?.linkUrl;
  return (
    <li className={cx('nt-item', !n.read && 'is-unread', `nt-item--${n.tone}`)} data-notice={n.key} data-kind={n.kind} data-read={String(n.read)} data-hidden={String(n.hidden)}>
      <span className="nt-item__icon" aria-hidden="true"><Icon name={CATEGORY_ICON[n.category]} size={18} /></span>
      <div className="nt-item__main">
        <p className="nt-item__title">
          {!n.read && <span className="visually-hidden">{t(`${N}.unreadMark`)} </span>}
          {n.kind === 'announcement'
            ? <span className="nt-item__link"><bdi>{text.title}</bdi></span>
            : <a className="nt-item__link" href={n.href} onClick={open}><bdi>{text.title}</bdi></a>}
          {!n.read && <Badge tone="brand">{t(`${N}.new`)}</Badge>}
        </p>
        {text.detail && <p className={cx('nt-item__detail', n.kind === 'announcement' && 'pc-pre')}><bdi>{text.detail}</bdi></p>}
        <p className="nt-item__meta st-small st-muted">{t(`${N}.categories.${n.category}`)} · <time dateTime={n.at}>{when(n.at, fmt)}</time></p>
        {!compact && n.lecture && <div className="nt-item__links"><LectureLinks l={n.lecture} now={now} /></div>}
        {!compact && link && (
          <p><a className="st-link-sm" href={link} target="_blank" rel="noopener noreferrer" data-testid="announcement-link" onClick={open}>
            {t(`${N}.openLink`)}<span className="visually-hidden"> ({t(`${N}.opensNew`)})</span></a></p>
        )}
      </div>
      {!compact && (
        <div className="nt-item__actions">
          {n.hidden
            ? <Button size="sm" variant="ghost" icon="eye" disabledReason={writeReason} onClick={() => { void mark([n.key], 'unread'); }} data-testid="notice-show">{t(`${N}.unhide`)}</Button>
            : <>
              <IconButton icon={n.read ? 'eyeOff' : 'check'} label={t(n.read ? `${N}.markUnread` : `${N}.markRead`)} disabledReason={writeReason}
                onClick={() => { void mark([n.key], n.read ? 'unread' : 'read'); }} data-testid="notice-read" />
              <IconButton icon="x" label={t(`${N}.hide`)} disabledReason={writeReason} onClick={() => { void mark([n.key], 'hidden'); }} data-testid="notice-hide" />
            </>}
        </div>
      )}
    </li>
  );
}

/** Home: the running announcements (Q-59 a), each can be hidden. */
export function AnnouncementBanner() {
  const { t } = useApp();
  const { notices, mark, writeReason } = useNotify();
  const list = homeAnnouncements(notices);
  if (!list.length) return null;
  return (
    <section className="st-stack nt-announcements" aria-label={t(`${N}.announcements`)} data-testid="home-announcements">
      {list.map((n) => (
        <div key={n.key} className="nt-announcement" role="note" data-announcement={n.announcement?.id}>
          <Icon name="chat" size={20} />
          <div className="nt-announcement__main">
            <p className="nt-announcement__title"><bdi>{n.title}</bdi></p>
            {n.announcement?.body && <p className="pc-pre st-small"><bdi>{n.announcement.body}</bdi></p>}
            {n.announcement?.linkUrl && (
              <a className="st-link-sm" href={n.announcement.linkUrl} target="_blank" rel="noopener noreferrer">
                {t(`${N}.openLink`)}<span className="visually-hidden"> ({t(`${N}.opensNew`)})</span></a>
            )}
          </div>
          <IconButton icon="x" label={t(`${N}.hideAnnouncement`)} disabledReason={writeReason} onClick={() => { void mark([n.key], 'hidden'); }} data-testid="announcement-hide" />
        </div>
      ))}
    </section>
  );
}

/** Home: the latest unread notifications (three) and a link to all of them. */
export function HomeNotices() {
  const { t, fmt } = useApp();
  const { notices, status } = useNotify();
  const unread = unreadOf(notices).filter((n) => n.kind !== 'announcement');
  const list = unread.slice(0, 3);
  return (
    <Card title={t(`${N}.home.title`)} headingLevel={2} data-testid="home-notices" data-unread={unread.length}
      actions={<a className="st-link-sm" href={appHref('notifications')}>{t(`${N}.home.all`)}</a>}>
      {status === 'loading' ? <p className="st-small st-muted">{t(`${N}.loading`)}</p>
        : list.length ? (
          <>
            <ul className="nt-list nt-list--compact">{list.map((n) => <NoticeItem key={n.key} n={n} compact />)}</ul>
            {unread.length > 3 && <p className="st-small st-muted">{t(`${N}.home.more`, { n: formatNumber(unread.length - 3, fmt) })}</p>}
          </>
        ) : <p className="st-small st-muted">{t(shown(notices).length ? `${N}.home.allRead` : `${N}.home.none`)}</p>}
    </Card>
  );
}

// ------------------------------------------------------------------ reminders

/** The add / edit form of a reminder; a free reminder (no item) needs its note. */
export function ReminderDialog({ open, onClose, target, reminder }: { open: boolean; onClose: () => void; target: ReminderTarget; reminder?: Reminder }) {
  const { t, settings } = useApp();
  const { addReminder, editReminder, writeReason, now } = useNotify();
  const formId = useId();
  const zone = settings.timeZone;
  const [d, setD] = useState<ReminderDraft>(() => defaultReminderDraft(new Date(), zone));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (open) { setD(reminder ? draftOfReminder(reminder, zone) : defaultReminderDraft(new Date(), zone)); setTried(false); }
  }, [open, reminder, zone]);
  const free = !target && !(reminder && (reminder.taskId || reminder.examId || reminder.lectureId || reminder.eventId));
  const errors = reminderErrors(d, free, now, zone);
  const v = (k?: string) => (tried && k ? t(`${N}.reminder.v.${k}`) : undefined);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || writeReason || Object.keys(reminderErrors(d, free, new Date(), zone)).length) return;
    setBusy(true);
    const at = reminderInstant(d, zone);
    const code = reminder ? await editReminder(reminder.id, at, d.note) : await addReminder(target, at, d.note);
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(reminder ? `${N}.reminder.edit` : free ? `${N}.reminder.newFree` : `${N}.reminder.new`)}
      footer={<>
        <Button onClick={onClose}>{t(`${N}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="reminder-save">{t(`${N}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="reminder-form">
        <div className="nt-row">
          <TextField name="reminder-date" type="date" dir="ltr" required label={t(`${N}.reminder.date`)} value={d.date} error={v(errors.date)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, date: ev.target.value })} />
          <TextField name="reminder-time" type="time" dir="ltr" step={60} required label={t(`${N}.reminder.time`)} value={d.time} error={v(errors.time)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => setD({ ...d, time: ev.target.value })} />
        </div>
        <TextArea name="reminder-note" rows={3} maxLength={NOTE_MAX} required={free} label={t(free ? `${N}.reminder.noteFree` : `${N}.reminder.note`)}
          hint={t(`${N}.reminder.zone`, { zone })} value={d.note} error={v(errors.note)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setD({ ...d, note: ev.target.value })} />
      </form>
    </Modal>
  );
}

/** Delete one reminder, after a confirmation. */
function DeleteReminder({ r, onClose }: { r: Reminder | null; onClose: () => void }) {
  const { t } = useApp();
  const { removeReminder, writeReason } = useNotify();
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={Boolean(r)} onClose={onClose} title={t(`${N}.reminder.deleteTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${N}.cancel`)}</Button>
        <Button variant="danger" loading={busy} disabledReason={writeReason} data-testid="reminder-delete-confirm"
          onClick={async () => { if (!r) return; setBusy(true); const code = await removeReminder(r.id); setBusy(false); if (!code) onClose(); }}>{t(`${N}.reminder.delete`)}</Button>
      </>}>
      <p>{t(`${N}.reminder.deleteDesc`)}</p>
    </Modal>
  );
}

/** One reminder in a list: when, its note or item, edit and delete. */
export function ReminderRow({ r, showItem, onEdit, onDelete, passed }: { r: Reminder; showItem: boolean; onEdit: () => void; onDelete: () => void; passed: boolean }) {
  const { t, fmt } = useApp();
  const { sources, writeReason } = useNotify();
  const item = sources ? reminderItem(r, sources.reminderItems) : null;
  return (
    <li className={cx('nt-reminder', passed && 'is-passed')} data-reminder={r.id} data-passed={String(passed)}>
      <div className="nt-reminder__main">
        <p className="nt-reminder__when"><Icon name="clock" size={16} /> <time dateTime={r.remindAt}>{when(r.remindAt, fmt)}</time>{passed && <> · <span className="st-muted">{t(`${N}.reminder.passed`)}</span></>}</p>
        {showItem && item && <p className="st-small"><a href={item.href}><bdi>{item.title}</bdi></a></p>}
        {r.note && <p className="st-small pc-pre"><bdi>{r.note}</bdi></p>}
      </div>
      <div className="nt-item__actions">
        <IconButton icon="edit" label={t(`${N}.reminder.edit`)} disabledReason={writeReason} onClick={onEdit} data-testid="reminder-edit" />
        <IconButton icon="trash" label={t(`${N}.reminder.delete`)} disabledReason={writeReason} onClick={onDelete} data-testid="reminder-delete" />
      </div>
    </li>
  );
}

/** A reminders list with its dialogs (used on an item page and on the notification page). */
export function ReminderList({ list, showItem, testId }: { list: Reminder[]; showItem: boolean; testId: string }) {
  const { t } = useApp();
  const { now } = useNotify();
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState<Reminder | null>(null);
  const { coming, passed } = splitReminders(list, now);
  return (
    <>
      {list.length ? (
        <ul className="nt-reminders" data-testid={testId} data-count={list.length}>
          {coming.map((r) => <ReminderRow key={r.id} r={r} showItem={showItem} passed={false} onEdit={() => setEditing(r)} onDelete={() => setDeleting(r)} />)}
          {passed.map((r) => <ReminderRow key={r.id} r={r} showItem={showItem} passed onEdit={() => setEditing(r)} onDelete={() => setDeleting(r)} />)}
        </ul>
      ) : <p className="st-small st-muted" data-testid={testId} data-count={0}>{t(`${N}.reminder.none`)}</p>}
      <ReminderDialog open={Boolean(editing)} onClose={() => setEditing(null)} target={null} reminder={editing ?? undefined} />
      <DeleteReminder r={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}

/** The "Reminders" card of a task, exam, lecture or personal event page (replaces the 3B "later" notice). */
export function ItemReminders({ target }: { target: NonNullable<ReminderTarget> }) {
  const { t } = useApp();
  const { sources, status, writeReason } = useNotify();
  const [adding, setAdding] = useState(false);
  const list = sources ? remindersOn(sources.reminders, target) : [];
  return (
    <Card title={t(`${N}.reminder.title`)} headingLevel={2} data-testid="item-reminders" data-kind={target.kind}
      actions={<Button size="sm" icon="plus" disabledReason={writeReason ?? (status !== 'ready' ? t(`${N}.loading`) : undefined)} onClick={() => setAdding(true)} data-testid="reminder-add">{t(`${N}.reminder.add`)}</Button>}>
      <div className="st-stack">
        <p className="st-small st-muted">{t(`${N}.reminder.itemHint.${target.kind}`)}</p>
        {status === 'error' ? <p className="st-small" role="alert">{t(`${N}.loadError`)}</p> : <ReminderList list={list} showItem={false} testId="reminder-list" />}
      </div>
      <ReminderDialog open={adding} onClose={() => setAdding(false)} target={target} />
    </Card>
  );
}
