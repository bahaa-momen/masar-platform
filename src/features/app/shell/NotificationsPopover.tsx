import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../../../i18n/I18nProvider';
import { IconButton } from '../../../components/ui';
import { EmptyState } from '../../../components/states';
import { Icon, type IconName } from '../../../components/icons/Icon';
import { useQuery } from '../../../services/data/DataGate';
import { formatDate, formatTime } from '../../../lib/format';
import { QueryView, SampleBadge } from '../common';
import { appHref } from '../nav';

const KIND_ICON: Record<string, IconName> = { task: 'tasks', exam: 'flag', lecture: 'layers', system: 'info' };

/** Bell: a labelled list of sample notifications. Nothing is ever sent (plan §3.2). */
export function NotificationsButton() {
  const { t, fmt } = useApp();
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLDivElement | null>(null);
  const q = useQuery((r) => r.notifications.list());
  const unread = q.status === 'ok' ? q.data.filter((n) => !n.read).length : 0;

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e: Event) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); wrap.current?.querySelector<HTMLButtonElement>('button')?.focus(); } };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="st-pop" ref={wrap}>
      <IconButton icon="bell" badge={unread > 0} label={unread ? t('student.notif.labelUnread', { n: unread }) : t('student.notif.label')}
        aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} />
      {open && (
        <div id={id} className="st-pop__panel" role="region" aria-label={t('student.notif.title')}>
          <div className="st-pop__head"><h2 className="st-pop__title">{t('student.notif.title')}</h2><SampleBadge /></div>
          <QueryView q={q} label={t('student.notif.title')} lines={3}>
            {(items) => items.length === 0
              ? <EmptyState icon="bell" title={t('student.notif.empty')} />
              : (
                <ul className="st-pop__list">
                  {items.map((n) => (
                    <li key={n.id} className={n.read ? '' : 'is-unread'}>
                      <Icon name={KIND_ICON[n.kind]} size={18} />
                      <div>
                        <p>{n.title}{!n.read && <span className="visually-hidden"> ({t('student.notif.unread')})</span>}</p>
                        <p className="st-muted st-small">{formatDate(new Date(n.at), fmt, 'short')} · {formatTime(new Date(n.at), fmt)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </QueryView>
          <p className="st-small st-muted">{t('student.notif.noSend')}</p>
          <a className="st-pop__more" href={appHref('notifications')} onClick={() => setOpen(false)}>{t('student.notif.all')}</a>
        </div>
      )}
    </div>
  );
}
