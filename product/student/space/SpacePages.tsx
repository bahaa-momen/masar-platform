import { useCallback, useEffect, useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, IconButton, Modal, TextArea, useToast } from '../../../src/components/ui';
import { EmptyState, ErrorState, PlannedNotice, Skeleton } from '../../../src/components/states';
import { formatDate, formatTime } from '../../../src/lib/format';
import { PageHeader, useAccess } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { announceAcademicChange } from '../courses/AcademicProvider';
import {
  NOTE_BODY_MAX, createQuickNote, createTask, deleteQuickNote, loadQuickNotes, toAcademicError, updateQuickNote, zoneOf,
  type AcademicErrorCode, type QuickNote,
} from '../courses/api';
import { taskFromNote } from '../templates/model';
import './space.css';

/** Texts: product.student.space.* */
const SP = 'product.student.space';

/**
 * The personal space (§7). Phase 8B: the ideas box (Q-61 a) — notes and ideas written in a second
 * (here or from the "+" of the top bar), edited, deleted, or turned into a task. Phase 8C adds the
 * personalisation of this space.
 */
export function ProductSpace({ rest }: { rest: string[] }) {
  const { t } = useApp();
  void rest;
  return (
    <div className="st-page" data-page="space" data-testid="product-space">
      <PageHeader title={t('student.nav.space')} description={t(`${SP}.desc`)} />
      <IdeasBox />
      <PlannedNotice title={t(`${SP}.laterTitle`)} description={t(`${SP}.laterDesc`)} />
    </div>
  );
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; notes: QuickNote[] };

function IdeasBox() {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const access = useAccess();
  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<QuickNote | null>(null);
  const [deleting, setDeleting] = useState<QuickNote | null>(null);
  const read = useCallback(async () => {
    try { setLoad({ status: 'ready', notes: await loadQuickNotes() }); } catch { setLoad((l) => (l.status === 'ready' ? l : { status: 'error' })); }
  }, []);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    const on = () => { void read(); };
    window.addEventListener('academic-changed', on);
    return () => window.removeEventListener('academic-changed', on);
  }, [read]);
  const run = async (key: string, job: () => Promise<unknown>, ok: string): Promise<AcademicErrorCode | null> => {
    setBusy(key);
    try { await job(); toast.show(ok, 'success'); await read(); setBusy(null); return null; }
    catch (e) { const code = toAcademicError(e).code; toast.show(t(`product.student.courses.errors.${code}`), 'error'); await read(); setBusy(null); return code; }
  };
  const bodyError = !text.trim() ? 'required' : text.length > NOTE_BODY_MAX ? 'tooLong' : undefined;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (writeReason || bodyError || busy) return;
    if (!(await run('add', () => createQuickNote(text), t(`${SP}.added`)))) { setText(''); setTried(false); }
  };
  const convert = (n: QuickNote) => run(n.id, async () => {
    const x = taskFromNote(n.body);
    const task = await createTask({ courseId: null, examId: null, title: x.title, description: x.description, dueAt: null, allDay: false, timeZone: zoneOf(settings.timeZone), priority: 'medium' });
    await updateQuickNote(n.id, { taskId: task.id });
    announceAcademicChange();
  }, t(`${SP}.converted`));
  const when = (iso: string) => `${formatDate(new Date(iso), fmt, 'short')} ${formatTime(new Date(iso), fmt)}`;
  return (
    <Card title={t(`${SP}.ideas.title`)} headingLevel={2} data-testid="ideas-box">
      <div className="st-stack">
        <p className="st-small st-muted">{t(`${SP}.ideas.hint`)}</p>
        <form noValidate onSubmit={add} className="st-stack" data-testid="idea-form">
          <TextArea name="idea-text" rows={3} maxLength={NOTE_BODY_MAX} label={t(`${SP}.ideas.new`)} value={text}
            error={tried && bodyError ? t(`product.student.planning.v.${bodyError}`) : undefined} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setText(ev.target.value)} />
          <div><Button type="submit" variant="primary" icon="plus" loading={busy === 'add'} disabledReason={writeReason} data-testid="idea-save">{t(`${SP}.ideas.add`)}</Button></div>
        </form>
        {load.status === 'loading' && <Skeleton lines={3} label={t(`${SP}.loading`)} />}
        {load.status === 'error' && <ErrorState title={t(`${SP}.loadErrorTitle`)} description={t(`${SP}.loadError`)} action={<Button onClick={() => { void read(); }}>{t(`${SP}.retry`)}</Button>} />}
        {load.status === 'ready' && (load.notes.length ? (
          <ul className="sp-ideas" data-testid="idea-list">
            {load.notes.map((n) => (
              <li key={n.id} className="sp-idea" data-idea={n.id} data-task={n.taskId ?? ''}>
                <div className="sp-idea__main">
                  <p className="sp-idea__body"><bdi>{n.body}</bdi></p>
                  <p className="st-small st-muted"><time dateTime={n.createdAt}>{when(n.createdAt)}</time>
                    {n.taskId && <> · <a href={appHref('tasks', n.taskId)} data-testid="idea-task">{t(`${SP}.ideas.openTask`)}</a></>}</p>
                </div>
                <div className="sp-idea__actions">
                  {!n.taskId && <Button size="sm" icon="tasks" loading={busy === n.id} disabledReason={writeReason} onClick={() => { void convert(n); }} data-testid="idea-convert">{t(`${SP}.ideas.convert`)}</Button>}
                  <IconButton icon="edit" label={t(`${SP}.ideas.edit`)} disabledReason={writeReason} onClick={() => setEditing(n)} data-testid="idea-edit" />
                  <IconButton icon="trash" label={t(`${SP}.ideas.delete`)} disabledReason={writeReason} onClick={() => setDeleting(n)} data-testid="idea-delete" />
                </div>
              </li>
            ))}
          </ul>
        ) : <EmptyState icon="edit" title={t(`${SP}.ideas.emptyTitle`)} description={t(`${SP}.ideas.emptyDesc`)} />)}
      </div>
      <EditIdea note={editing} onClose={() => setEditing(null)} onSave={(n, body) => run(n.id, () => updateQuickNote(n.id, { body }), t(`${SP}.saved`))} writeReason={writeReason} />
      <Modal open={Boolean(deleting)} onClose={() => setDeleting(null)} title={t(`${SP}.ideas.deleteTitle`)}
        footer={<>
          <Button onClick={() => setDeleting(null)}>{t(`${SP}.cancel`)}</Button>
          <Button variant="danger" disabledReason={writeReason} loading={Boolean(deleting && busy === deleting.id)} data-testid="idea-delete-confirm"
            onClick={async () => { if (!deleting) return; if (!(await run(deleting.id, () => deleteQuickNote(deleting.id), t(`${SP}.deleted`)))) setDeleting(null); }}>{t(`${SP}.ideas.delete`)}</Button>
        </>}>
        <p>{t(deleting?.taskId ? `${SP}.ideas.deleteKeepsTask` : `${SP}.ideas.deleteDesc`)}</p>
      </Modal>
    </Card>
  );
}

function EditIdea({ note, onClose, onSave, writeReason }: { note: QuickNote | null; onClose: () => void; onSave: (n: QuickNote, body: string) => Promise<AcademicErrorCode | null>; writeReason: string | undefined }) {
  const { t } = useApp();
  const formId = useId();
  const [body, setBody] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (note) { setBody(note.body); setTried(false); } }, [note]);
  const err = !body.trim() ? 'required' : body.length > NOTE_BODY_MAX ? 'tooLong' : undefined;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!note || err || busy || writeReason) return;
    setBusy(true);
    const code = await onSave(note, body);
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={Boolean(note)} onClose={onClose} title={t(`${SP}.ideas.edit`)}
      footer={<>
        <Button onClick={onClose}>{t(`${SP}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="idea-edit-save">{t(`${SP}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} data-testid="idea-edit-form">
        <TextArea name="idea-edit-text" rows={5} maxLength={NOTE_BODY_MAX} label={t(`${SP}.ideas.text`)} value={body}
          error={tried && err ? t(`product.student.planning.v.${err}`) : undefined} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => setBody(ev.target.value)} />
      </form>
    </Modal>
  );
}
