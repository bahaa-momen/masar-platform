import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextArea, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatDate, formatTime } from '../../src/lib/format';
import { useNow } from '../../src/lib/useNow';
import { AdminPage } from '../../src/features/admin/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import {
  BODY_MAX, TITLE_MAX, annErrors, annPayload, formOf, loadAnnouncements, saveAnnouncement, statusOf, stopAnnouncement, toAnnError,
  type AdminAnnouncement, type AnnForm, type AnnouncementStatus,
} from './announcementsApi';
import { Tips } from './Tips';
import { Verses } from './Verses';
import './announcements.css';

/**
 * Phase 8A — the admin section "Announcements" (Q-59 a). Only for staff holding announcements.manage
 * (the owner by default; others when the owner grants it). A message to every subscriber: title,
 * text, an optional https link, from now or a set time, until an optional end; edit, or stop it for
 * good. Every change goes through an audited database function. Students see it on their home page
 * and among their notifications, and can hide it for themselves. Phase 8C: the daily tips (Tips.tsx) below.
 */
const A = 'product.admin.announcements';
const TONE: Record<AnnouncementStatus, 'brand' | 'gold' | 'neutral' | 'danger'> = { running: 'brand', scheduled: 'gold', ended: 'neutral', stopped: 'neutral' };
type Dialog = { kind: 'add' } | { kind: 'edit'; a: AdminAnnouncement } | { kind: 'stop'; a: AdminAnnouncement } | null;

export function Announcements() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { reset } = useAdmin();
  const toast = useToast();
  const now = useNow(30000);
  const [list, setList] = useState<AdminAnnouncement[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);

  const load = useCallback(async () => {
    try { setList(await loadAnnouncements(client)); setFailed(false); } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);
  /** After a change: this page and the dashboard (the audit log shows the change). */
  const done = async (msg: string) => { toast.show(msg, 'success'); await load(); reset(); };
  const at = (iso: string) => `${formatDate(new Date(iso), fmt, 'short')} ${formatTime(new Date(iso), fmt)}`;

  return (
    <AdminPage title={t('admin.nav.announcements')} description={t(`${A}.desc`)}
      actions={<Button variant="primary" icon="plus" onClick={() => setDialog({ kind: 'add' })} disabledReason={list === null ? t(`${A}.loading`) : undefined} data-testid="ann-add">{t(`${A}.add`)}</Button>}>
      <div className="ad-stack" data-testid="announcements-admin">
        {failed && <p className="ad-callout" role="alert">{t(`${A}.loadError`)}</p>}
        {list && !list.length && <EmptyState icon="chat" title={t(`${A}.empty`)} description={t(`${A}.emptyDesc`)} />}
        {list && list.length > 0 && (
          <ul className="an-list" data-testid="ann-list">
            {list.map((a) => {
              // the clock of useNow can be up to 30 s behind a row the database just wrote
              const st = statusOf(a, new Date(Math.max(now.getTime(), Date.now())));
              return (
                <li key={a.id} data-announcement={a.id} data-status={st}>
                  <Card title={<bdi>{a.title}</bdi>} meta={<Badge tone={TONE[st]}>{t(`${A}.status.${st}`)}</Badge>}
                    actions={st === 'stopped' || st === 'ended' ? undefined : <>
                      <Button size="sm" icon="edit" onClick={() => setDialog({ kind: 'edit', a })} data-testid="ann-edit">{t(`${A}.edit`)}</Button>
                      <Button size="sm" variant="danger" onClick={() => setDialog({ kind: 'stop', a })} data-testid="ann-stop">{t(`${A}.stop`)}</Button>
                    </>}>
                    <div className="ad-stack">
                      {a.body && <p className="an-text"><bdi>{a.body}</bdi></p>}
                      {a.linkUrl && <p className="ad-small an-meta" dir="ltr"><a href={a.linkUrl} target="_blank" rel="noopener noreferrer">{a.linkUrl}</a></p>}
                      <p className="ad-small ad-muted an-meta">
                        {t(`${A}.from`, { at: at(a.startsAt) })}{' · '}{a.endsAt ? t(`${A}.until`, { at: at(a.endsAt) }) : t(`${A}.noEnd`)}
                        {a.stoppedAt && <>{' · '}{t(`${A}.stoppedAt`, { at: at(a.stoppedAt) })}</>}
                      </p>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
        <p className="ad-small ad-muted">{t(`${A}.privacy`)}</p>
        <Tips />
        <Verses />
      </div>
      <AnnDialog dialog={dialog?.kind === 'add' || dialog?.kind === 'edit' ? dialog : null} onClose={() => setDialog(null)} onDone={done} />
      <StopDialog a={dialog?.kind === 'stop' ? dialog.a : null} onClose={() => setDialog(null)} onDone={done} />
    </AdminPage>
  );
}

function AnnDialog({ dialog, onClose, onDone }: { dialog: { kind: 'add' } | { kind: 'edit'; a: AdminAnnouncement } | null; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t, settings } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const formId = useId();
  const zone = settings.timeZone;
  const editing = dialog?.kind === 'edit' ? dialog.a : null;
  const [f, setF] = useState<AnnForm>(() => formOf(null, zone));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (dialog) { setF(formOf(editing, zone)); setTried(false); } }, [dialog, editing, zone]);
  const errors = useMemo(() => annErrors(f, zone, new Date()), [f, zone]);
  const v = (k?: string) => (tried && k ? t(`${A}.v.${k}`) : undefined);
  const set = <K extends keyof AnnForm>(k: K, val: AnnForm[K]) => setF((x) => ({ ...x, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (busy || Object.keys(annErrors(f, zone, new Date())).length) return;
    setBusy(true);
    try {
      await saveAnnouncement(client, editing?.id ?? null, annPayload(f, zone));
      onClose();
      await onDone(t(editing ? `${A}.saved` : `${A}.published`));
    } catch (err) { toast.show(t(`${A}.errors.${toAnnError(err).code}`), 'error'); }
    setBusy(false);
  };
  return (
    <Modal open={Boolean(dialog)} onClose={onClose} title={t(editing ? `${A}.editTitle` : `${A}.addTitle`)}
      footer={<>
        <Button onClick={onClose}>{t(`${A}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="ann-save">{t(editing ? `${A}.save` : `${A}.publish`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="ad-stack" data-testid="ann-form">
        <TextField name="ann-title" label={t(`${A}.f.title`)} required maxLength={TITLE_MAX} value={f.title} error={v(errors.title)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
        <TextArea name="ann-body" label={t(`${A}.f.body`)} rows={4} maxLength={BODY_MAX} value={f.body} error={v(errors.body)}
          onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('body', ev.target.value)} />
        <TextField name="ann-link" dir="ltr" inputMode="url" label={t(`${A}.f.link`)} hint={t(`${A}.f.linkHint`)} value={f.link} error={v(errors.link)}
          onChange={(ev: ChangeEvent<HTMLInputElement>) => set('link', ev.target.value)} />
        <Checkbox name="ann-now" label={t(`${A}.f.startNow`)} checked={f.startNow} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startNow', ev.target.checked)} />
        {!f.startNow && (
          <div className="an-row">
            <TextField name="ann-start-date" type="date" dir="ltr" label={t(`${A}.f.startDate`)} value={f.startDate} error={v(errors.start)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startDate', ev.target.value)} />
            <TextField name="ann-start-time" type="time" dir="ltr" step={60} label={t(`${A}.f.startTime`)} value={f.startTime}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('startTime', ev.target.value)} />
          </div>
        )}
        <div className="an-row">
          <TextField name="ann-end-date" type="date" dir="ltr" label={t(`${A}.f.endDate`)} hint={t(`${A}.f.endHint`)} value={f.endDate} error={v(errors.end)}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('endDate', ev.target.value)} />
          <TextField name="ann-end-time" type="time" dir="ltr" step={60} label={t(`${A}.f.endTime`)} value={f.endTime}
            onChange={(ev: ChangeEvent<HTMLInputElement>) => set('endTime', ev.target.value)} />
        </div>
        <p className="ad-small ad-muted">{t(`${A}.f.zone`, { zone })}</p>
      </form>
    </Modal>
  );
}

function StopDialog({ a, onClose, onDone }: { a: AdminAnnouncement | null; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={Boolean(a)} onClose={onClose} title={t(`${A}.stopTitle`, { title: a?.title ?? '' })}
      footer={<>
        <Button onClick={onClose}>{t(`${A}.cancel`)}</Button>
        <Button variant="danger" loading={busy} data-testid="ann-stop-confirm" onClick={async () => {
          if (!a) return;
          setBusy(true);
          try { await stopAnnouncement(client, a.id); onClose(); await onDone(t(`${A}.stopped`, { title: a.title })); }
          catch (e) { toast.show(t(`${A}.errors.${toAnnError(e).code}`), 'error'); }
          setBusy(false);
        }}>{t(`${A}.stop`)}</Button>
      </>}>
      <p>{t(`${A}.stopDesc`)}</p>
    </Modal>
  );
}
