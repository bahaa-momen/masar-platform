import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, IconButton, Modal, Progress, Select, TextField, useToast } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, localeTag } from '../../../src/lib/format';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  AcademicError, createFileRow, createFolder, deleteFiles, deleteFolder, fileText, finalizeFile, signedLink, toAcademicError, updateFile, updateFolder, uploadObject,
  type AcademicData, type LibFile, type LibFolder,
} from '../courses/api';
import {
  ACCEPT, MAX_DEPTH, QUOTA_BYTES, canAddFolder, childFolders, filesIn, filesUnder, formatBytes, kindOf, moveTargets, nameError, pathOf, planUploads,
  previewOf, renameKeepingExt, staleUploads, subtreeOf, treeOrder, usedBytes, type FileKind,
} from './model';
import './library.css';

/** Texts: product.student.library.* */
export const LB = 'product.student.library';
const KIND_ICON: Record<FileKind, IconName> = { pdf: 'book', image: 'eye', doc: 'edit', slides: 'grid', sheet: 'chart', text: 'log', audio: 'play', video: 'play' };

/**
 * Phase 6A — the university library (§20; plan docs/phase6-plan.md): #app/library (the top) and
 * #app/library/f/<folder id>. Folders, upload (pick or drop, several at once, progress, cancel),
 * download, rename, move, delete for real, preview, space used. Files go from the browser straight
 * to the private Supabase bucket (never through Netlify).
 */
export function ProductLibrary({ rest }: { rest: string[] }) {
  return (
    <AcademicProvider>
      <div className="st-page" data-page="library" data-testid="product-library">
        <AcademicGate>{(data) => <Library data={data} folderId={rest[0] === 'f' && rest[1] ? rest[1] : null} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

type Dialog =
  | { kind: 'folder'; folder?: LibFolder }
  | { kind: 'renameFile'; file: LibFile }
  | { kind: 'move'; folder?: LibFolder; file?: LibFile }
  | { kind: 'delete'; folder?: LibFolder; file?: LibFile }
  | { kind: 'preview'; file: LibFile }
  | null;

type Upload = { key: string; name: string; size: number; sent: number; state: 'waiting' | 'sending' | 'done' | 'error' | 'cancelled'; error?: string; ctrl: AbortController };

function Library({ data, folderId: wanted }: { data: AcademicData; folderId: string | null }) {
  const { t, fmt } = useApp();
  const { writeReason, reload } = useAcademic();
  const toast = useToast();
  const locale = localeTag(fmt.lang, fmt.numerals);
  const folder = wanted ? data.folders.find((f) => f.id === wanted) ?? null : null;
  const folderId = folder?.id ?? null;
  const crumbs = pathOf(data.folders, folderId);
  const folders = childFolders(data.folders, folderId);
  const files = filesIn(data.files, folderId);
  const used = usedBytes(data.files);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const busy = uploads.some((u) => u.state === 'waiting' || u.state === 'sending');

  // An upload left unfinished long ago (tab closed…): remove its object (if any) and its row.
  const cleaned = useRef(false);
  useEffect(() => {
    if (cleaned.current || writeReason) return;
    cleaned.current = true;
    const stale = staleUploads(data.files, new Date());
    if (stale.length) void deleteFiles(stale).then(() => reload()).catch(() => {});
  }, [data.files, writeReason, reload]);

  const setU = (key: string, p: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)));

  /** Q-35 / Q-38: checked before anything is sent; then one file at a time (row → object → finalize). */
  const startUpload = async (picked: File[]) => {
    if (!picked.length || writeReason) return;
    const plan = planUploads(picked.map((f) => ({ name: f.name, size: f.size })), [...files.map((f) => f.name), ...folders.map((f) => f.name)], used);
    const batch: Array<Upload & { file: File; plan: (typeof plan)[number] }> = picked.map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`, name: 'name' in plan[i] ? (plan[i] as { name: string }).name : file.name, size: file.size, sent: 0,
      state: 'error' in plan[i] ? 'error' : 'waiting', error: 'error' in plan[i] ? (plan[i] as { error: string }).error : undefined, ctrl: new AbortController(), file, plan: plan[i],
    }));
    setUploads((list) => [...list.filter((u) => u.state === 'waiting' || u.state === 'sending'), ...batch.map(({ file: _f, plan: _p, ...u }) => u)]);
    let ok = 0;
    for (const u of batch) {
      if (!('name' in u.plan) || u.ctrl.signal.aborted) continue;
      const p = u.plan;
      setU(u.key, { state: 'sending' });
      let row: LibFile | null = null;
      try {
        row = await createFileRow({ folderId, name: p.name, mimeType: p.mime, sizeBytes: p.size });
        await uploadObject(row, u.file, (sent) => setU(u.key, { sent }), u.ctrl.signal);
        await finalizeFile(row.id);
        setU(u.key, { state: 'done', sent: u.size });
        ok += 1;
      } catch (e) {
        const aborted = e instanceof Error && e.message === 'aborted';
        const code = aborted ? undefined : toAcademicError(e).code;
        setU(u.key, { state: aborted ? 'cancelled' : 'error', error: code ? `server.${code}` : undefined });
        // nothing half-done stays behind: the object (if stored) and the row go
        if (row) await deleteFiles([row]).catch(() => {});
      }
    }
    if (ok) toast.show(t(`${LB}.upload.doneToast`, { n: ok }), 'success');
    await reload().catch(() => {});
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; void startUpload(list); };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setDragging(false);
    if (writeReason || busy) return;
    void startUpload(Array.from(e.dataTransfer.files ?? []));
  };

  const download = async (f: LibFile) => {
    try {
      const url = await signedLink(f, true);
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener'; a.download = f.name;
      document.body.append(a); a.click(); a.remove();
    } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };

  const pct = Math.min(100, Math.round((used / QUOTA_BYTES) * 1000) / 10);
  return (
    <>
      <PageHeader title={t('student.nav.library')} description={t(`${LB}.desc`)}
        actions={<>
          <Button icon="plus" onClick={() => setDialog({ kind: 'folder' })} disabledReason={writeReason ?? (canAddFolder(data.folders, folderId) ? undefined : t(`${LB}.v.depth`, { n: MAX_DEPTH }))} data-testid="add-folder">{t(`${LB}.newFolder`)}</Button>
          <Button variant="primary" icon="upload" onClick={() => picker.current?.click()} disabledReason={writeReason ?? (busy ? t(`${LB}.upload.busy`) : undefined)} data-testid="upload-open">{t(`${LB}.upload.button`)}</Button>
        </>} />
      <input ref={picker} type="file" multiple accept={ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={onPick} data-testid="upload-input" />

      <Card title={t(`${LB}.space.title`)} headingLevel={2} data-testid="library-space" data-used={used}>
        <Progress value={pct} label={t(`${LB}.space.title`)} tone={pct >= 90 ? 'gold' : 'brand'}
          valueText={t(`${LB}.space.line`, { used: formatBytes(used, locale), total: formatBytes(QUOTA_BYTES, locale) })} />
        <p className="st-small st-muted">{t(`${LB}.space.line`, { used: formatBytes(used, locale), total: formatBytes(QUOTA_BYTES, locale) })} · {t(`${LB}.space.perFile`, { size: formatBytes(52428800, locale) })}</p>
      </Card>

      <nav className="lb-crumbs" aria-label={t(`${LB}.crumbs`)} data-testid="library-crumbs">
        <ol>
          <li><a href={appHref('library')} aria-current={folderId === null ? 'page' : undefined}><Icon name="folder" size={16} /> {t(`${LB}.top`)}</a></li>
          {crumbs.map((c) => <li key={c.id}><a href={appHref('library', 'f', c.id)} aria-current={c.id === folderId ? 'page' : undefined}><bdi>{c.name}</bdi></a></li>)}
        </ol>
      </nav>
      {wanted && !folder && <p className="st-small st-muted" role="status">{t(`${LB}.folderGone`)}</p>}

      {uploads.length > 0 && <UploadList uploads={uploads} locale={locale} onCancel={(k) => { const u = uploads.find((x) => x.key === k); u?.ctrl.abort(); if (u?.state === 'waiting') setU(k, { state: 'cancelled' }); }}
        onClear={() => setUploads((l) => l.filter((u) => u.state === 'waiting' || u.state === 'sending'))} />}

      <div className={`lb-drop${dragging ? ' is-dragging' : ''}`} data-testid="library-drop"
        onDragOver={(e: DragEvent<HTMLDivElement>) => { if (!writeReason) { e.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
        {folders.length === 0 && files.length === 0 ? (
          <EmptyState title={t(`${LB}.empty.title`)} description={t(writeReason ? `${LB}.empty.readOnly` : `${LB}.empty.desc`)} />
        ) : (
          <ul className="lb-list" aria-label={t(`${LB}.listLabel`)}>
            {folders.map((f) => {
              const n = filesUnder(data.files, data.folders, f.id).length;
              return (
                <li key={f.id} className="lb-row" data-folder={f.id}>
                  <Icon name="folder" size={20} />
                  <a className="lb-row__name" href={appHref('library', 'f', f.id)}><bdi>{f.name}</bdi></a>
                  <span className="lb-row__meta st-small st-muted">{t(`${LB}.folderCount`, { n: subtreeOf(data.folders, f.id).size - 1, files: n })}</span>
                  <span className="lb-row__actions">
                    <IconButton icon="edit" size="sm" label={t(`${LB}.rename`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'folder', folder: f })} data-testid="folder-rename" />
                    <IconButton icon="arrowNext" size="sm" label={t(`${LB}.move`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'move', folder: f })} data-testid="folder-move" />
                    <IconButton icon="trash" size="sm" label={t(`${LB}.delete`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'delete', folder: f })} data-testid="folder-delete" />
                  </span>
                </li>
              );
            })}
            {files.map((f) => {
              const k = kindOf(f.mimeType);
              const ready = f.status === 'ready';
              return (
                <li key={f.id} className="lb-row" data-file={f.id} data-status={f.status}>
                  <Icon name={KIND_ICON[k]} size={20} />
                  {ready
                    ? <button type="button" className="lb-row__name lb-row__open" onClick={() => setDialog({ kind: 'preview', file: f })} data-testid="file-open"><bdi>{f.name}</bdi></button>
                    : <span className="lb-row__name"><bdi>{f.name}</bdi></span>}
                  <span className="lb-row__meta st-small st-muted">
                    {t(`${LB}.kind.${k}`)} · <span dir="ltr">{formatBytes(f.sizeBytes, locale)}</span> · {formatDate(new Date(f.createdAt), fmt, 'short')}
                    {!ready && <> · <Badge tone="gold">{t(`${LB}.unfinished`)}</Badge></>}
                  </span>
                  <span className="lb-row__actions">
                    {ready && <IconButton icon="download" size="sm" label={t(`${LB}.download`)} onClick={() => { void download(f); }} data-testid="file-download" />}
                    {ready && <IconButton icon="edit" size="sm" label={t(`${LB}.rename`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'renameFile', file: f })} data-testid="file-rename" />}
                    {ready && <IconButton icon="arrowNext" size="sm" label={t(`${LB}.move`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'move', file: f })} data-testid="file-move" />}
                    <IconButton icon="trash" size="sm" label={t(`${LB}.delete`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'delete', file: f })} data-testid="file-delete" />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {!writeReason && <p className="lb-drop__hint st-small st-muted">{t(`${LB}.upload.dropHint`)}</p>}
      </div>

      <NameDialog dialog={dialog} data={data} parentId={folderId} onClose={() => setDialog(null)} />
      <MoveDialog dialog={dialog} data={data} onClose={() => setDialog(null)} />
      <DeleteDialog dialog={dialog} data={data} onClose={() => setDialog(null)} />
      <PreviewDialog dialog={dialog} onClose={() => setDialog(null)} onDownload={(f) => { void download(f); }} />
    </>
  );
}

function UploadList({ uploads, locale, onCancel, onClear }: { uploads: Upload[]; locale: string; onCancel: (key: string) => void; onClear: () => void }) {
  const { t } = useApp();
  const finished = uploads.every((u) => u.state !== 'waiting' && u.state !== 'sending');
  return (
    <Card title={t(`${LB}.upload.title`)} headingLevel={2} data-testid="upload-list"
      actions={finished ? <Button size="sm" onClick={onClear} data-testid="upload-clear">{t(`${LB}.upload.clear`)}</Button> : undefined}>
      <ul className="lb-uploads">
        {uploads.map((u) => (
          <li key={u.key} data-upload-state={u.state} data-upload-name={u.name}>
            <div className="lb-uploads__head">
              <bdi className="lb-uploads__name">{u.name}</bdi>
              <span className="st-small st-muted" dir="ltr">{formatBytes(u.size, locale)}</span>
              {(u.state === 'waiting' || u.state === 'sending') && <Button size="sm" onClick={() => onCancel(u.key)} data-testid="upload-cancel">{t(`${LB}.upload.cancel`)}</Button>}
            </div>
            {u.state === 'sending' && <Progress value={u.size ? Math.round((u.sent / u.size) * 100) : 0} label={t(`${LB}.upload.progress`, { name: u.name })} />}
            <p className={`st-small ${u.state === 'error' ? 'lb-error' : 'st-muted'}`} role={u.state === 'error' ? 'alert' : undefined}>
              {u.state === 'error' ? t(u.error?.startsWith('server.') ? `product.student.courses.errors.${u.error.slice(7)}` : `${LB}.upload.err.${u.error ?? 'type'}`) : t(`${LB}.upload.state.${u.state}`)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** New folder / rename a folder / rename a file. */
function NameDialog({ dialog, data, parentId, onClose }: { dialog: Dialog; data: AcademicData; parentId: string | null; onClose: () => void }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const formId = useId();
  const open = dialog?.kind === 'folder' || dialog?.kind === 'renameFile';
  const folder = dialog?.kind === 'folder' ? dialog.folder : undefined;
  const file = dialog?.kind === 'renameFile' ? dialog.file : undefined;
  const what = file ? 'file' : 'folder';
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (open) { setName(file?.name ?? folder?.name ?? ''); setError(undefined); } }, [open, file, folder]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || writeReason) return;
    const value = file ? renameKeepingExt(file.name, name) : name.trim();
    const err = nameError(value, what);
    if (err) { setError(t(`${LB}.v.${err}`)); return; }
    setBusy(true);
    const code = await act(async () => {
      if (file) await updateFile(file.id, { name: value });
      else if (folder) await updateFolder(folder.id, { name: value });
      else await createFolder(parentId, value);
    }, t(file || folder ? `${LB}.toast.renamed` : `${LB}.toast.folderCreated`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(file ? `${LB}.renameFile` : folder ? `${LB}.renameFolder` : `${LB}.newFolder`)}
      footer={<>
        <Button onClick={onClose}>{t(`${LB}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} disabledReason={writeReason} data-testid="name-submit">{t(`${LB}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} data-testid="name-form">
        <TextField name="lib-name" label={t(`${LB}.name`)} required value={name} maxLength={what === 'file' ? 200 : 120} error={error}
          hint={file ? t(`${LB}.keepExt`) : undefined} onChange={(ev: ChangeEvent<HTMLInputElement>) => setName(ev.target.value)} />
        {data.folders.length === 0 && !file && !folder && <p className="ui-field__hint">{t(`${LB}.folderHint`)}</p>}
      </form>
    </Modal>
  );
}

function MoveDialog({ dialog, data, onClose }: { dialog: Dialog; data: AcademicData; onClose: () => void }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const open = dialog?.kind === 'move';
  const folder = dialog?.kind === 'move' ? dialog.folder : undefined;
  const file = dialog?.kind === 'move' ? dialog.file : undefined;
  const targets = useMemo<Array<string | null>>(() => {
    if (folder) return moveTargets(data.folders, folder.id);
    if (file) return [null, ...data.folders.map((f) => f.id)].filter((id) => id !== file.folderId);
    return [];
  }, [folder, file, data.folders]);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => { if (open) setTo(''); }, [open]);
  const order = treeOrder(data.folders);
  const options = [
    ...(targets.includes(null) ? [{ value: '__top__', label: t(`${LB}.top`) }] : []),
    ...order.filter((o) => targets.includes(o.folder.id)).map((o) => ({ value: o.folder.id, label: `${'— '.repeat(o.level - 1)}${o.folder.name}` })),
  ];
  const go = async () => {
    if (!to || busy || writeReason) return;
    const target = to === '__top__' ? null : to;
    setBusy(true);
    const code = await act(async () => {
      if (folder) await updateFolder(folder.id, { parentId: target });
      else if (file) await updateFile(file.id, { folderId: target });
    }, t(`${LB}.toast.moved`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(`${LB}.moveTitle`, { name: folder?.name ?? file?.name ?? '' })}
      footer={<>
        <Button onClick={onClose}>{t(`${LB}.cancel`)}</Button>
        <Button variant="primary" icon="arrowNext" loading={busy} disabledReason={writeReason ?? (to ? undefined : t(`${LB}.chooseTarget`))} onClick={() => { void go(); }} data-testid="move-submit">{t(`${LB}.move`)}</Button>
      </>}>
      {options.length === 0 ? <p data-testid="move-none">{t(`${LB}.noTarget`)}</p> : (
        <Select name="lib-move-to" label={t(`${LB}.moveTo`)} value={to} placeholder={t(`${LB}.chooseTarget`)} options={options}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => setTo(ev.target.value)} />
      )}
      {folder && <p className="ui-field__hint">{t(`${LB}.moveHint`, { n: MAX_DEPTH })}</p>}
    </Modal>
  );
}

/** Q-39 (a): a real delete, after a confirmation that says what goes (files inside a folder too). */
function DeleteDialog({ dialog, data, onClose }: { dialog: Dialog; data: AcademicData; onClose: () => void }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const open = dialog?.kind === 'delete';
  const folder = dialog?.kind === 'delete' ? dialog.folder : undefined;
  const file = dialog?.kind === 'delete' ? dialog.file : undefined;
  const unique = folder ? filesUnder(data.files, data.folders, folder.id) : [];
  const subs = folder ? subtreeOf(data.folders, folder.id).size - 1 : 0;
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy || writeReason) return;
    setBusy(true);
    const code = await act(async () => {
      if (file) await deleteFiles([file]);
      else if (folder) { if (unique.length) await deleteFiles(unique); await deleteFolder(folder.id); }
    }, t(`${LB}.toast.deleted`));
    setBusy(false);
    if (!code) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={t(folder ? `${LB}.deleteFolderTitle` : `${LB}.deleteFileTitle`, { name: folder?.name ?? file?.name ?? '' })}
      footer={<>
        <Button onClick={onClose}>{t(`${LB}.cancel`)}</Button>
        <Button variant="danger" icon="trash" loading={busy} disabledReason={writeReason} onClick={() => { void go(); }} data-testid="delete-confirm">{t(`${LB}.delete`)}</Button>
      </>}>
      <p data-testid="delete-text">{folder ? t(`${LB}.deleteFolderText`, { files: unique.length, folders: subs }) : t(`${LB}.deleteFileText`)}</p>
    </Modal>
  );
}

/** Q-40 (a): PDF, images, audio, video and text inside the site; the rest is downloaded. */
function PreviewDialog({ dialog, onClose, onDownload }: { dialog: Dialog; onClose: () => void; onDownload: (f: LibFile) => void }) {
  const { t } = useApp();
  const file = dialog?.kind === 'preview' ? dialog.file : undefined;
  const kind = file ? previewOf(file.mimeType) : null;
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null); setText(null); setErr(null);
    if (!file || !kind) return;
    let live = true;
    signedLink(file, false).then(async (u) => {
      if (!live) return;
      if (kind === 'text') {
        const body = await fileText(file);
        if (live) setText(body);
      } else setUrl(u);
    }).catch((e: unknown) => { if (live) setErr(t(`product.student.courses.errors.${(e instanceof AcademicError ? e : toAcademicError(e)).code}`)); });
    return () => { live = false; };
  }, [file, kind, t]);
  return (
    <Modal open={!!file} onClose={onClose} title={file?.name ?? ''}
      footer={<>
        <Button onClick={onClose}>{t(`${LB}.close`)}</Button>
        {file && <Button variant="primary" icon="download" onClick={() => onDownload(file)} data-testid="preview-download">{t(`${LB}.download`)}</Button>}
      </>}>
      <div className="lb-preview" data-testid="preview" data-kind={kind ?? 'none'}>
        {!kind && <p>{t(`${LB}.noPreview`)}</p>}
        {err && <p className="lb-error" role="alert">{err}</p>}
        {kind && !err && !url && text === null && <p className="st-muted" role="status">{t(`${LB}.loading`)}</p>}
        {url && kind === 'pdf' && <iframe src={url} title={file?.name ?? ''} className="lb-preview__frame" data-testid="preview-pdf" />}
        {url && kind === 'image' && <img src={url} alt={file?.name ?? ''} className="lb-preview__img" data-testid="preview-image" />}
        {url && kind === 'audio' && <audio src={url} controls className="lb-preview__media" data-testid="preview-audio" />}
        {url && kind === 'video' && <video src={url} controls className="lb-preview__media" data-testid="preview-video" />}
        {text !== null && <pre className="lb-preview__text" dir="auto" data-testid="preview-text">{text}</pre>}
      </div>
    </Modal>
  );
}
