import { WaitingMark } from '../../offline/OfflineUi';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Card, Checkbox, IconButton, Modal, Segmented, TextArea, TextField, useToast } from '../../../src/components/ui';
import { useAuth } from '../../../src/services/auth';
import { useProductAuth } from '../../auth/ProductAuth';
import { EmptyState, ErrorState, Skeleton } from '../../../src/components/states';
import { formatDate, formatTime } from '../../../src/lib/format';
import { PageHeader, useAccess } from '../../../src/features/app/common';
import { GROUPS, appHref } from '../../../src/features/app/nav';
import { AcademicProvider, announceAcademicChange } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  NOTE_BODY_MAX, createQuickNote, createTask, deleteQuickNote, loadQuickNotes, toAcademicError, updateQuickNote, zoneOf,
  type AcademicErrorCode, type QuickNote,
} from '../courses/api';
import { taskFromNote } from '../templates/model';
import { DISPLAY_NAME_MAX, removeAvatar, updateDisplayName, updateWhatsapp, uploadAvatar, type PersonalSpaceInput } from '../courses/api';
import { normalisePhone, rules } from '../../../src/lib/validation';
import { useSpace } from './SpaceProvider';
import { Avatar, SP, toAvatarBlob } from './parts';
import { CAL_VIEWS, HOME_WIDGETS, MOTIVATION_MAX, NAV_IDS, TASK_VIEWS, move, orderIn, sortGroup } from './model';
import './space.css';
import { UniLinks } from '../notebook/UniLinks';

/**
 * The personal space (§7). Phase 8B: the ideas box (Q-61 a) — notes and ideas written in a second
 * (here or from the "+" of the top bar), edited, deleted, or turned into a task. Phase 8C: her picture
 * and name, and the personalisation (home widgets, menu order, default views, motivation, verses, tip).
 */
export function ProductSpace({ rest }: { rest: string[] }) {
  const { t } = useApp();
  void rest;
  return (
    <div className="st-page" data-page="space" data-testid="product-space">
      <PageHeader title={t('student.nav.space')} description={t(`${SP}.desc`)} />
      <ProfileCard />
      {/* 14J: her university links (general, and every course's) */}
      <AcademicProvider><AcademicGate>{(data) => <UniLinks courses={data.courses} />}</AcademicGate></AcademicProvider>
      <Personalize />
      <IdeasBox />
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
                  <p className="sp-idea__body"><bdi>{n.body}</bdi> <WaitingMark id={n.id} /></p>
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

// ------------------------------------------------------------------ Phase 8C

function ProfileCard() {
  const { t } = useApp();
  const toast = useToast();
  const access = useAccess();
  const { session } = useAuth();
  const auth = useProductAuth();
  const { avatar, reloadAvatar } = useSpace();
  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(session?.user.fullName ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  useEffect(() => { setName(session?.user.fullName ?? ''); }, [session?.user.fullName]);
  // Phase 13J: her WhatsApp number — editable even when read-only, since it is how she renews
  const [phone, setPhone] = useState(session?.user.phone ?? '');
  const [phoneTried, setPhoneTried] = useState(false);
  useEffect(() => { setPhone(session?.user.phone ?? ''); }, [session?.user.phone]);
  const phoneErr = rules.intlPhone()(phone, {});
  const phoneSame = (normalisePhone(phone) ?? null) === (session?.user.phone ?? null);
  const savePhone = async (e: FormEvent) => {
    e.preventDefault();
    setPhoneTried(true);
    if (phoneErr || busy || phoneSame) return;
    setBusy('phone');
    try { await updateWhatsapp(normalisePhone(phone)); await auth.refresh(); toast.show(t(`${SP}.profile.phoneSaved`), 'success'); setPhoneTried(false); } catch (x) { fail(x); }
    setBusy(null);
  };
  const nameErr = !name.trim() ? 'required' : name.trim().length > DISPLAY_NAME_MAX ? 'tooLong' : undefined;
  const fail = (e: unknown) => toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error');
  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (nameErr || busy || writeReason) return;
    setBusy('name');
    try { await updateDisplayName(name); await auth.refresh(); toast.show(t(`${SP}.profile.nameSaved`), 'success'); setTried(false); } catch (x) { fail(x); }
    setBusy(null);
  };
  const pick = async (ev: ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0];
    ev.target.value = '';
    if (!f) return;
    let blob: Blob;
    try { blob = await toAvatarBlob(f); } catch { toast.show(t(`${SP}.profile.badImage`), 'error'); return; }
    setBusy('pic');
    try { await uploadAvatar(blob); await reloadAvatar(); toast.show(t(`${SP}.profile.picSaved`), 'success'); } catch (x) { fail(x); }
    setBusy(null);
  };
  const drop = async () => {
    setBusy('drop');
    try { await removeAvatar(); await reloadAvatar(); toast.show(t(`${SP}.profile.picRemoved`), 'success'); } catch (x) { fail(x); }
    setBusy(null);
  };
  return (
    <Card title={t(`${SP}.profile.title`)} headingLevel={2} data-testid="space-profile">
      <div className="sp-profile">
        <div className="sp-profile__pic">
          <Avatar name={name || '?'} size={96} />
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" tabIndex={-1} aria-hidden="true"
            onChange={(ev: ChangeEvent<HTMLInputElement>) => { void pick(ev); }} data-testid="avatar-input" />
          <div className="sp-profile__btns">
            <Button size="sm" icon="upload" loading={busy === 'pic'} disabledReason={writeReason} onClick={() => file.current?.click()} data-testid="avatar-pick">
              {t(avatar ? `${SP}.profile.change` : `${SP}.profile.add`)}</Button>
            {avatar && <Button size="sm" icon="trash" variant="ghost" loading={busy === 'drop'} disabledReason={writeReason} onClick={() => { void drop(); }} data-testid="avatar-remove">{t(`${SP}.profile.remove`)}</Button>}
          </div>
          <p className="st-small st-muted">{t(`${SP}.profile.picHint`)}</p>
        </div>
        <form noValidate onSubmit={saveName} className="st-stack sp-profile__name" data-testid="name-form">
          <TextField name="display-name" label={t(`${SP}.profile.name`)} value={name} maxLength={DISPLAY_NAME_MAX} autoComplete="name"
            error={tried && nameErr ? t(`product.student.planning.v.${nameErr}`) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => setName(ev.target.value)} />
          <div><Button type="submit" variant="primary" loading={busy === 'name'} disabledReason={writeReason} data-testid="name-save">{t(`${SP}.save`)}</Button></div>
        </form>
        <form noValidate onSubmit={savePhone} className="st-stack sp-profile__name" data-testid="phone-form">
          <TextField name="whatsapp" type="tel" dir="ltr" inputMode="tel" autoComplete="tel" label={t(`${SP}.profile.phone`)} hint={t(`${SP}.profile.phoneHint`)} value={phone}
            error={phoneTried && phoneErr ? t(phoneErr.key, phoneErr.vars) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => setPhone(ev.target.value)} />
          <div><Button type="submit" variant="primary" loading={busy === 'phone'} disabled={phoneSame} data-testid="phone-save">{t(`${SP}.save`)}</Button></div>
        </form>
      </div>
    </Card>
  );
}

const draftOf = (s: PersonalSpaceInput): PersonalSpaceInput => ({
  ...s, homeOrder: orderIn(HOME_WIDGETS, s.homeOrder), navOrder: orderIn(NAV_IDS, s.navOrder),
});
const DEFAULT_DRAFT: PersonalSpaceInput = {
  homeOrder: [...HOME_WIDGETS], homeHidden: [], navOrder: [...NAV_IDS], motivation: '', tasksView: 'open', calendarView: 'month', showVerses: true, showTip: true, startHidden: false,
};

function Personalize() {
  const { t } = useApp();
  const toast = useToast();
  const access = useAccess();
  const { space, ready, save, verses, versesReady } = useSpace();
  // Phase 10E: the switch is there while the verses load, and stays only if the owner has approved some
  const versesOn = !versesReady || verses.length > 0;
  const writeReason = access.state === 'readOnly' ? t('product.student.courses.readOnly') : undefined;
  const [d, setD] = useState<PersonalSpaceInput>(() => draftOf(space));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setD(draftOf(space)); }, [space]);
  const set = (p: Partial<PersonalSpaceInput>) => setD((x) => ({ ...x, ...p }));
  const motErr = d.motivation.trim().length > MOTIVATION_MAX ? 'tooLong' : undefined;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason || motErr) return;
    setBusy(true);
    try { await save(d); toast.show(t(`${SP}.custom.saved`), 'success'); }
    catch (x) { toast.show(t(`product.student.courses.errors.${toAcademicError(x).code}`), 'error'); }
    setBusy(false);
  };
  const hidden = new Set(d.homeHidden);
  const toggle = (id: string, on: boolean) => set({ homeHidden: on ? d.homeHidden.filter((x) => x !== id) : [...d.homeHidden, id] });
  const moveNav = (group: string[], id: string, by: -1 | 1) => {
    const sorted = sortGroup(group, d.navOrder);
    const moved = move(sorted, id, by);
    // rebuild the full order: every group keeps its place, this group takes the new order
    const full = GROUPS.flatMap((g) => (g.sections.some((s) => s.id === id) ? moved : sortGroup(g.sections.map((s) => s.id), d.navOrder)));
    set({ navOrder: full });
  };
  if (!ready) return <Skeleton lines={4} label={t(`${SP}.loading`)} />;
  return (
    <Card title={t(`${SP}.custom.title`)} headingLevel={2} data-testid="space-custom">
      <form noValidate onSubmit={submit} className="st-stack" data-testid="custom-form">
        <p className="st-small st-muted">{t(`${SP}.custom.hint`)} <a href={`${appHref('settings')}`} data-testid="custom-to-settings">{t(`${SP}.custom.toSettings`)}</a></p>

        <fieldset className="sp-fieldset" data-testid="custom-home">
          <legend className="sp-legend">{t(`${SP}.custom.home`)}</legend>
          <ol className="sp-order">
            {d.homeOrder.map((id, i) => (
              <li key={id} className={`sp-order__row ${hidden.has(id) ? 'is-off' : ''}`} data-widget-row={id}>
                <Checkbox label={t(`${SP}.widgets.${id}`)} checked={!hidden.has(id)} onChange={(ev: ChangeEvent<HTMLInputElement>) => toggle(id, ev.target.checked)} data-testid={`show-${id}`} />
                <span className="sp-order__btns">
                  <IconButton icon="chevronDown" className="sp-up" size="sm" label={t(`${SP}.custom.up`, { name: t(`${SP}.widgets.${id}`) })} disabledReason={i === 0 ? t(`${SP}.custom.first`) : undefined}
                    onClick={() => set({ homeOrder: move(d.homeOrder, id, -1) })} data-testid={`up-${id}`} />
                  <IconButton icon="chevronDown" size="sm" label={t(`${SP}.custom.down`, { name: t(`${SP}.widgets.${id}`) })} disabledReason={i === d.homeOrder.length - 1 ? t(`${SP}.custom.last`) : undefined}
                    onClick={() => set({ homeOrder: move(d.homeOrder, id, 1) })} data-testid={`down-${id}`} />
                </span>
              </li>
            ))}
          </ol>
        </fieldset>

        <fieldset className="sp-fieldset" data-testid="custom-nav">
          <legend className="sp-legend">{t(`${SP}.custom.nav`)}</legend>
          <p className="st-small st-muted">{t(`${SP}.custom.navHint`)}</p>
          {GROUPS.map((g) => {
            const ids = sortGroup(g.sections.map((s) => s.id), d.navOrder);
            if (ids.length < 2) return null;
            return (
              <div key={g.id} className="sp-nav-group">
                <p className="sp-nav-group__title">{t(`student.groups.${g.id}`)}</p>
                <ol className="sp-order">
                  {ids.map((id, i) => (
                    <li key={id} className="sp-order__row" data-nav-row={id}>
                      <span>{t(`student.nav.${id}`)}</span>
                      <span className="sp-order__btns">
                        <IconButton icon="chevronDown" className="sp-up" size="sm" label={t(`${SP}.custom.up`, { name: t(`student.nav.${id}`) })} disabledReason={i === 0 ? t(`${SP}.custom.first`) : undefined}
                          onClick={() => moveNav(ids, id, -1)} data-testid={`nav-up-${id}`} />
                        <IconButton icon="chevronDown" size="sm" label={t(`${SP}.custom.down`, { name: t(`student.nav.${id}`) })} disabledReason={i === ids.length - 1 ? t(`${SP}.custom.last`) : undefined}
                          onClick={() => moveNav(ids, id, 1)} data-testid={`nav-down-${id}`} />
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </fieldset>

        <Segmented legend={t(`${SP}.custom.tasksView`)} name="space-tasks-view" value={d.tasksView}
          options={TASK_VIEWS.map((v) => ({ value: v, label: t(`product.student.tasks.when.${v}`) }))} onChange={(v) => set({ tasksView: v as PersonalSpaceInput['tasksView'] })} />
        <Segmented legend={t(`${SP}.custom.calendarView`)} name="space-cal-view" value={d.calendarView}
          options={CAL_VIEWS.map((v) => ({ value: v, label: t(`student.calendar.${v}`) }))} onChange={(v) => set({ calendarView: v as PersonalSpaceInput['calendarView'] })} />

        <TextField name="motivation" label={t(`${SP}.custom.motivation`)} hint={t(`${SP}.custom.motivationHint`)} value={d.motivation} maxLength={MOTIVATION_MAX}
          error={motErr ? t(`product.student.planning.v.${motErr}`) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => set({ motivation: ev.target.value })} />

        {versesOn && <Checkbox label={t(`${SP}.custom.showVerses`)} checked={d.showVerses} onChange={(ev: ChangeEvent<HTMLInputElement>) => set({ showVerses: ev.target.checked })} data-testid="show-verses" />}
        <Checkbox label={t(`${SP}.custom.showTip`)} checked={d.showTip} onChange={(ev: ChangeEvent<HTMLInputElement>) => set({ showTip: ev.target.checked })} data-testid="show-tip" />

        <div className="pc-actions">
          <Button type="submit" variant="primary" loading={busy} disabledReason={writeReason} data-testid="custom-save">{t(`${SP}.custom.save`)}</Button>
          <Button onClick={() => setD(DEFAULT_DRAFT)} disabledReason={writeReason} data-testid="custom-reset">{t(`${SP}.custom.reset`)}</Button>
        </div>
      </form>
    </Card>
  );
}
