import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { useApp } from '../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, Progress, Select, Table, TextArea, TextField, useToast } from '../../src/components/ui';
import { EmptyState } from '../../src/components/states';
import { formatDate, formatNumber, localeTag } from '../../src/lib/format';
import { AdminPage } from '../../src/features/admin/ui';
import { useAdmin } from '../../src/features/admin/store';
import { useProductAuth } from '../auth/ProductAuth';
import {
  ACCEPT, EMPTY_PUBLIC_FORM, EMPTY_PUBLIC_QUERY, MAX_FILE_BYTES, courseLabel, formOf, formatBytes, kindOf, previewOf, publicFormErrors, searchPublic, typeOf,
  type PublicField, type PublicForm, type PublicItem,
} from '../library/shared';
import '../library/preview.css';
import { LibError, addItem, deleteItem, itemLink, itemText, loadItems, loadUsage, setPublished, setQuota, toLibError, updateItem } from './libraryApi';

/**
 * Phase 6C — the admin section "Public library" (Q-42 … Q-47, all (a)). Only for staff holding
 * library.manage (the owner by default; others when the owner grants it, Q-43). Add a file with
 * the mandatory rights confirmation (Q-46), edit its details, publish / hide, delete for real,
 * search, and the space bar; the owner also sets the limit (Q-44). Every change goes through an
 * audited database function. Nothing here reads a student's content or who saved what (§34).
 */
const L = 'product.admin.library';
const MB = 1048576;
type Status = 'all' | PublicItem['status'];
type Dialog = { kind: 'add' } | { kind: 'edit'; item: PublicItem } | { kind: 'delete'; item: PublicItem } | { kind: 'preview'; item: PublicItem } | null;

export function PublicLibrary() {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const { can, reset } = useAdmin();
  const toast = useToast();
  const locale = localeTag(fmt.lang, fmt.numerals);
  const [items, setItems] = useState<PublicItem[] | null>(null);
  const [usage, setUsage] = useState<{ usedBytes: number; quotaMb: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, u] = await Promise.all([loadItems(client), loadUsage(client)]);
      setItems(list); setUsage(u); setFailed(false);
    } catch { setFailed(true); }
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  const errText = (e: unknown) => t(`${L}.errors.${toLibError(e).code}`);
  /** After a change: this page and the dashboard (the audit log shows the change). */
  const done = async (msg: string) => { toast.show(msg, 'success'); await load(); reset(); };

  const rows = useMemo(() => {
    const list = items ?? [];
    const found = text.trim() ? new Set(searchPublic(list, { ...EMPTY_PUBLIC_QUERY, text }).map((i) => i.id)) : null;
    return list.filter((i) => (status === 'all' || i.status === status) && (!found || found.has(i.id)));
  }, [items, text, status]);

  const publish = async (i: PublicItem, on: boolean) => {
    setBusyId(i.id);
    try { await setPublished(client, i.id, on); await done(t(on ? `${L}.published` : `${L}.hidden`, { title: i.title })); } catch (e) { toast.show(errText(e), 'error'); await load(); }
    setBusyId(null);
  };

  const quotaBytes = (usage?.quotaMb ?? 1024) * MB;
  const pct = usage ? Math.min(100, Math.round((usage.usedBytes / quotaBytes) * 1000) / 10) : 0;
  return (
    <AdminPage title={t('admin.nav.library')} description={t(`${L}.desc`)}
      actions={<Button variant="primary" icon="upload" onClick={() => setDialog({ kind: 'add' })} disabledReason={items === null ? t(`${L}.loading`) : undefined} data-testid="pl-add">{t(`${L}.add`)}</Button>}>
      <div className="ad-stack" data-testid="public-library-admin">
        {failed && <p className="ad-callout" role="alert">{t(`${L}.loadError`)}</p>}
        <Card title={t(`${L}.space`)} headingLevel={2} data-testid="pl-space" data-used={usage?.usedBytes ?? ''} data-quota={usage ? quotaBytes : ''}>
          {usage ? <>
            <Progress value={pct} label={t(`${L}.space`)} tone={pct >= 90 ? 'gold' : 'brand'}
              valueText={t(`${L}.spaceLine`, { used: formatBytes(usage.usedBytes, locale), total: formatBytes(quotaBytes, locale) })} />
            <p className="ad-small ad-muted">{t(`${L}.spaceLine`, { used: formatBytes(usage.usedBytes, locale), total: formatBytes(quotaBytes, locale) })} · {t(`${L}.perFile`, { size: formatBytes(MAX_FILE_BYTES, locale) })}</p>
            {usage.usedBytes > quotaBytes && <p className="ad-small" role="status">{t(`${L}.over`)}</p>}
            {can('settings.manage') && <QuotaSetting mb={usage.quotaMb} onSaved={() => done(t(`${L}.quotaSaved`))} />}
          </> : <p className="ad-small ad-muted">{t(`${L}.loading`)}</p>}
        </Card>
        <div className="ad-filters">
          <TextField name="pl-search" type="search" label={t(`${L}.search`)} value={text} onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} data-testid="pl-search" />
          <Select name="pl-status" label={t(`${L}.statusLabel`)} value={status} data-testid="pl-status"
            options={(['all', 'published', 'draft', 'uploading'] as Status[]).map((s) => ({ value: s, label: s === 'all' ? t('admin.common.all') : t(`${L}.status.${s}`) }))}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => setStatus(e.currentTarget.value as Status)} />
        </div>
        {items !== null && (
          <Table caption={t(`${L}.caption`, { n: rows.length })} rowKey={(r) => r.id} rows={rows}
            empty={<EmptyState title={t(`${L}.empty`)} description={t(`${L}.emptyDesc`)} icon="folder" />}
            columns={[
              { key: 'title', header: t(`${L}.f.title`), render: (r) => (
                <span className="ad-cell-main" data-pl={r.id} data-status={r.status}>
                  {r.status === 'uploading' ? <bdi>{r.title}</bdi>
                    : <button type="button" className="lb-row__open" onClick={() => setDialog({ kind: 'preview', item: r })} data-testid="pl-open"><bdi>{r.title}</bdi></button>}
                  <span className="ad-small ad-muted"><bdi>{r.fileName}</bdi>{r.author ? ` · ${t(`${L}.by`, { name: r.author })}` : ''}</span>
                </span>) },
              { key: 'where', header: t(`${L}.where`), render: (r) => <bdi>{[r.university, r.specialization, courseLabel(r)].filter(Boolean).join(' · ') || t(`${L}.general`)}</bdi> },
              { key: 'status', header: t(`${L}.statusLabel`), render: (r) => <Badge tone={r.status === 'published' ? 'success' : r.status === 'draft' ? 'neutral' : 'warning'}>{t(`${L}.status.${r.status}`)}</Badge> },
              { key: 'size', header: t(`${L}.size`), numeric: true, render: (r) => <span dir="ltr">{formatBytes(r.sizeBytes, locale)}</span> },
              { key: 'date', header: t(`${L}.date`), render: (r) => formatDate(new Date(r.publishedAt ?? r.createdAt), fmt, 'short') },
              { key: 'actions', header: t('admin.common.action'), render: (r) => (
                <span className="ad-row-actions" data-pl-actions={r.id}>
                  {r.status === 'draft' && <Button size="sm" variant="primary" loading={busyId === r.id} onClick={() => { void publish(r, true); }} data-testid="pl-publish">{t(`${L}.publish`)}</Button>}
                  {r.status === 'published' && <Button size="sm" loading={busyId === r.id} onClick={() => { void publish(r, false); }} data-testid="pl-hide">{t(`${L}.hide`)}</Button>}
                  {r.status !== 'uploading' && <Button size="sm" variant="ghost" icon="edit" onClick={() => setDialog({ kind: 'edit', item: r })} data-testid="pl-edit">{t(`${L}.edit`)}</Button>}
                  <Button size="sm" variant="ghost" icon="trash" onClick={() => setDialog({ kind: 'delete', item: r })} data-testid="pl-delete">{t(`${L}.delete`)}</Button>
                </span>) },
            ]} />
        )}
      </div>
      <ItemDialog dialog={dialog} onClose={() => setDialog(null)} onDone={done} usage={usage} />
      <DeleteDialog item={dialog?.kind === 'delete' ? dialog.item : null} onClose={() => setDialog(null)} onDone={done} />
      <PreviewDialog item={dialog?.kind === 'preview' ? dialog.item : null} onClose={() => setDialog(null)} />
    </AdminPage>
  );
}

/** Owner only (Q-44 a): the public library's limit, in GB (0.1 – 50). Lowering it deletes nothing. */
function QuotaSetting({ mb, onSaved }: { mb: number; onSaved: () => Promise<void> }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [text, setText] = useState(String(Math.round((mb / 1024) * 100) / 100));
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const v = Number(text.trim().replace(',', '.'));
    if (!Number.isFinite(v) || v < 0.1 || v > 50) { setError(t(`${L}.quotaRange`)); return; }
    setError(undefined); setBusy(true);
    try { await setQuota(client, Math.round(v * 1024)); await onSaved(); } catch (e) { toast.show(t(`${L}.errors.${toLibError(e).code}`), 'error'); }
    setBusy(false);
  };
  return (
    <div className="ad-stack" data-testid="pl-quota" data-mb={mb}>
      <TextField name="pl-quota-gb" inputMode="decimal" dir="ltr" label={t(`${L}.quotaLabel`)} hint={t(`${L}.quotaHint`, { now: formatNumber(Math.round((mb / 1024) * 100) / 100, fmt) })} value={text} error={error}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setText(e.currentTarget.value)} />
      <div className="ad-actions"><Button loading={busy} onClick={() => { void save(); }} data-testid="pl-quota-save">{t(`${L}.quotaSave`)}</Button></div>
    </div>
  );
}

const FIELDS: Array<{ k: PublicField; area?: boolean }> = [
  { k: 'title' }, { k: 'university' }, { k: 'specialization' }, { k: 'courseName' }, { k: 'courseCode' }, { k: 'author' }, { k: 'description', area: true },
];

/** Add (file + details + rights confirmation) or edit (details only). */
function ItemDialog({ dialog, onClose, onDone, usage }: { dialog: Dialog; onClose: () => void; onDone: (msg: string) => Promise<void>; usage: { usedBytes: number; quotaMb: number } | null }) {
  const { t, fmt } = useApp();
  const { client } = useProductAuth();
  const locale = localeTag(fmt.lang, fmt.numerals);
  const open = dialog?.kind === 'add' || dialog?.kind === 'edit';
  const editing = dialog?.kind === 'edit' ? dialog.item : null;
  const [form, setForm] = useState<PublicForm>(EMPTY_PUBLIC_FORM);
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState<string | undefined>(undefined);
  const [rights, setRights] = useState(false);
  const [publishNow, setPublishNow] = useState(true);
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [serverErr, setServerErr] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!open) return;
    setForm(editing ? formOf(editing) : EMPTY_PUBLIC_FORM); setFile(null); setFileErr(undefined); setRights(false); setPublishNow(true);
    setTried(false); setSent(null); setServerErr(null);
  }, [open, editing]);
  const errors = publicFormErrors(form, !editing, rights);
  const err = (k: string): string | undefined => (tried && errors[k as keyof typeof errors] ? t(`${L}.v.${errors[k as keyof typeof errors]}`, { n: 10, max: 30 }) : undefined);
  const set = (k: keyof PublicForm) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { const v = e.currentTarget.value; setForm((f) => ({ ...f, [k]: v })); };

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f) return;
    const ty = typeOf(f.name);
    const room = usage ? usage.quotaMb * MB - usage.usedBytes : Infinity;
    setFileErr(!ty ? t(`${L}.v.type`) : f.size > MAX_FILE_BYTES ? t(`${L}.v.size`, { size: formatBytes(MAX_FILE_BYTES, locale) }) : f.size > room ? t(`${L}.errors.storageFull`) : undefined);
    setFile(f);
    if (!form.title.trim()) setForm((x) => ({ ...x, title: f.name.replace(/\.[a-z0-9]{1,8}$/i, '').slice(0, 200).trim() }));
  };

  const submit = async () => {
    setTried(true); setServerErr(null);
    if (Object.keys(errors).length) return;
    try {
      if (editing) {
        await updateItem(client, editing.id, form);
        onClose(); await onDone(t(`${L}.saved`));
        return;
      }
      if (!file || fileErr) { setFileErr(fileErr ?? t(`${L}.v.file`)); return; }
      const ty = typeOf(file.name);
      if (!ty) return;
      ctrl.current = new AbortController();
      setSent(0);
      await addItem(client, form, file, { name: file.name.replace(/[/\\\u0000-\u001f]/g, '_').slice(-200), mime: ty.mime, size: file.size }, rights, publishNow, (n) => setSent(n), ctrl.current.signal);
      setSent(null); onClose();
      await onDone(t(publishNow ? `${L}.addedPublished` : `${L}.addedDraft`));
    } catch (e) {
      setSent(null);
      const code = e instanceof LibError ? e.code : toLibError(e).code;
      if (code !== 'aborted') setServerErr(t(`${L}.errors.${code}`));
    }
  };
  const sending = sent !== null;
  const footer: ReactNode = <>
    <Button variant="ghost" onClick={() => { if (sending) ctrl.current?.abort(); else onClose(); }} data-testid="pl-cancel">{t(sending ? `${L}.cancelUpload` : 'admin.common.cancel')}</Button>
    <Button variant="primary" loading={sending} onClick={() => { void submit(); }} data-testid="pl-save">{t(editing ? `${L}.save` : `${L}.upload`)}</Button>
  </>;
  return (
    <Modal open={open} onClose={() => { if (!sending) onClose(); }} title={editing ? t(`${L}.editTitle`, { title: editing.title }) : t(`${L}.addTitle`)} footer={footer}>
      <div className="ad-stack" data-testid="pl-form">
        {!editing && <>
          <input ref={picker} type="file" accept={ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={pick} data-testid="pl-file" />
          <div className="ad-stack">
            <Button icon="upload" onClick={() => picker.current?.click()} disabledReason={sending ? t(`${L}.sending`) : undefined} data-testid="pl-pick">{t(file ? `${L}.changeFile` : `${L}.pickFile`)}</Button>
            {file && <p className="ad-small" data-testid="pl-picked"><bdi>{file.name}</bdi> · <span dir="ltr">{formatBytes(file.size, locale)}</span> · {t(`${L}.kind.${kindOf(typeOf(file.name)?.mime ?? '')}`)}</p>}
            {(fileErr || (tried && !file)) && <p className="ad-small lb-error" role="alert">{fileErr ?? t(`${L}.v.file`)}</p>}
            {sending && file && <Progress value={file.size ? Math.round(((sent ?? 0) / file.size) * 100) : 0} label={t(`${L}.sending`)} />}
          </div>
        </>}
        {FIELDS.map(({ k, area }) => (area
          ? <TextArea key={k} name={`pl-${k}`} label={t(`${L}.f.${k}`)} value={form[k]} error={err(k)} maxLength={1000} rows={3} onChange={set(k)} />
          : <TextField key={k} name={`pl-${k}`} label={t(`${L}.f.${k}`)} hint={k === 'university' || k === 'specialization' || k === 'courseName' ? t(`${L}.whereHint`) : undefined}
              required={k === 'title'} value={form[k]} error={err(k)} onChange={set(k)} />))}
        <TextField name="pl-tags" label={t(`${L}.f.tags`)} hint={t(`${L}.tagsHint`)} value={form.tagsText} error={err('tags')} onChange={set('tagsText')} />
        {!editing && <>
          <Checkbox name="pl-rights" label={t(`${L}.rights`)} checked={rights} error={err('rights')}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setRights(e.currentTarget.checked)} data-testid="pl-rights" />
          <Checkbox name="pl-publish-now" label={t(`${L}.publishNow`)} checked={publishNow}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setPublishNow(e.currentTarget.checked)} data-testid="pl-publish-now" />
        </>}
        {serverErr && <p className="ad-callout" role="alert" data-testid="pl-error">{serverErr}</p>}
      </div>
    </Modal>
  );
}

function DeleteDialog({ item, onClose, onDone }: { item: PublicItem | null; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!item) return;
    setBusy(true);
    try { await deleteItem(client, item); onClose(); await onDone(t(`${L}.deleted`, { title: item.title })); } catch (e) { toast.show(t(`${L}.errors.${toLibError(e).code}`), 'error'); }
    setBusy(false);
  };
  return (
    <Modal open={!!item} onClose={onClose} title={t(`${L}.deleteTitle`)}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('admin.common.cancel')}</Button>
        <Button variant="danger" loading={busy} onClick={() => { void go(); }} data-testid="pl-delete-confirm">{t(`${L}.delete`)}</Button>
      </>}>
      <p>{t(`${L}.deleteText`, { title: item?.title ?? '' })}</p>
    </Modal>
  );
}

/** What staff see before publishing (same rules as the students' preview, Q-40 a). */
function PreviewDialog({ item, onClose }: { item: PublicItem | null; onClose: () => void }) {
  const { t } = useApp();
  const { client } = useProductAuth();
  const toast = useToast();
  const kind = item ? previewOf(item.mimeType) : null;
  const [url, setUrl] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null); setBody(null); setErr(null);
    if (!item || !kind) return;
    let live = true;
    (kind === 'text' ? itemText(client, item).then((b) => { if (live) setBody(b); }) : itemLink(client, item, false).then((u) => { if (live) setUrl(u); }))
      .catch((e: unknown) => { if (live) setErr(t(`${L}.errors.${toLibError(e).code}`)); });
    return () => { live = false; };
  }, [item, kind, client, t]);
  const download = async () => {
    if (!item) return;
    try {
      const u = await itemLink(client, item, true);
      const a = document.createElement('a'); a.href = u; a.rel = 'noopener'; a.download = item.fileName; document.body.append(a); a.click(); a.remove();
    } catch (e) { toast.show(t(`${L}.errors.${toLibError(e).code}`), 'error'); }
  };
  return (
    <Modal open={!!item} onClose={onClose} title={item?.title ?? ''}
      footer={<>
        <Button onClick={onClose}>{t(`${L}.close`)}</Button>
        <Button variant="primary" icon="download" onClick={() => { void download(); }} data-testid="pl-download">{t(`${L}.download`)}</Button>
      </>}>
      <div className="lb-preview" data-testid="pl-preview" data-kind={kind ?? 'none'}>
        {!kind && <p>{t(`${L}.noPreview`)}</p>}
        {err && <p className="lb-error" role="alert">{err}</p>}
        {kind && !err && !url && body === null && <p className="ad-muted" role="status">{t(`${L}.loading`)}</p>}
        {url && kind === 'pdf' && <iframe src={url} title={item?.title ?? ''} className="lb-preview__frame" />}
        {url && kind === 'image' && <img src={url} alt={item?.title ?? ''} className="lb-preview__img" />}
        {url && kind === 'audio' && <audio src={url} controls className="lb-preview__media" />}
        {url && kind === 'video' && <video src={url} controls className="lb-preview__media" />}
        {body !== null && <pre className="lb-preview__text" dir="auto" data-testid="pl-preview-text">{body}</pre>}
      </div>
    </Modal>
  );
}
