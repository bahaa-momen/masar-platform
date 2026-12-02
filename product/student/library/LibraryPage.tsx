import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HelpLink } from '../help/HelpPage';
import type { ChangeEvent, DragEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, IconButton, Modal, Progress, Select, TextField, useToast } from '../../../src/components/ui';
import { EmptyState } from '../../../src/components/states';
import { Icon, type IconName } from '../../../src/components/icons/Icon';
import { formatDate, localeTag } from '../../../src/lib/format';
import { useFreeTool, useIsFree, useMyLimits } from '../../pricing/FreeLimits';
import { PageHeader } from '../../../src/features/app/common';
import { appHref } from '../../../src/features/app/nav';
import { AcademicProvider, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  createFolder, deleteFiles, deleteFolder, trashFiles, toAcademicError, updateFile, updateFolder,
  type AcademicData, type LibFile, type LibFolder,
} from '../courses/api';
import { useLectureName } from '../schedule/parts';
import { lectureNumbers } from '../schedule/model';
import {
  ACCEPT, EMPTY_QUERY, MAX_DEPTH, allTags, byCourse, canAddFolder, childFolders, filesIn, filesUnder, formatBytes, kindOf, linksOf, moveTargets, nameError, pathOf, planUploads,
  queryActive, renameKeepingExt, searchFiles, staleUploads, subtreeOf, treeOrder, unlinkedFiles, usedBytes, type FileKind, type FileQuery, type SortKey,
} from './model';
import { FavoriteButton, FileDetailsDialog, FilePreviewDialog, LB, TagList, useDownload } from './parts';
import { uploadOne } from './upload';
import { PublicPreviewDialog, PublicRow, PublicView, SavedView } from './public';
import { ContentHits, TextIndexCard } from './content';
import { searchSaved, type PublicItem } from '../../library/shared';
import '../../library/preview.css';
import './library.css';
import { WhyPaid } from '../../pricing/WhyPaid';
import { NotebookMoved } from '../notebook/NotebookPage';

export { LB };
export const KIND_ICON: Record<FileKind, IconName> = { pdf: 'book', image: 'eye', doc: 'edit', slides: 'grid', sheet: 'chart', text: 'log', audio: 'play', video: 'play' };

/**
 * Phase 6A — the university library (§20; plan docs/phase6-plan.md): #app/library (the top) and
 * #app/library/f/<folder id>. Folders, upload (pick or drop, several at once, progress, cancel),
 * download, rename, move, delete for real, preview, space used. Files go from the browser straight
 * to the private Supabase bucket (never through Netlify).
 */
export function ProductLibrary({ rest }: { rest: string[] }) {
  const view: View = rest[0] === 'courses' ? 'courses' : rest[0] === 'favorites' ? 'favorites' : rest[0] === 'public' ? 'public' : rest[0] === 'saved' ? 'saved' : rest[0] === 'notebook' ? 'notebook' : 'folders';
  return (
    <AcademicProvider>
      <div className="st-page" data-page="library" data-testid="product-library" data-view={view}>
        <AcademicGate>{(data) => <Library data={data} view={view} folderId={rest[0] === 'f' && rest[1] ? rest[1] : null}
          open={rest[0] === 'file' && rest[1] ? { id: rest[1], page: Math.max(1, Math.min(100000, Number(rest[2]) || 1)) } : null} />}</AcademicGate>
      </div>
    </AcademicProvider>
  );
}

type View = 'folders' | 'courses' | 'favorites' | 'public' | 'saved' | 'notebook';

/** "Lecture 3 · title" for a lecture id. */
export function useLectureLabel(data: AcademicData): (id: string) => string {
  const name = useLectureName();
  const nums = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);
  return (id: string) => { const l = data.lectures.find((x) => x.id === id); return l ? name(l, nums.get(id)) : '—'; };
}
type Dialog =
  | { kind: 'folder'; folder?: LibFolder }
  | { kind: 'details'; file: LibFile }
  | { kind: 'renameFile'; file: LibFile }
  | { kind: 'move'; folder?: LibFolder; file?: LibFile }
  | { kind: 'delete'; folder?: LibFolder; file?: LibFile }
  | { kind: 'preview'; file: LibFile; page?: number }
  | null;

type Upload = { key: string; name: string; size: number; sent: number; state: 'waiting' | 'sending' | 'done' | 'error' | 'cancelled'; error?: string; ctrl: AbortController };

/** Phase 9A: #app/library/file/<id>/<page> (a content search result) opens that file in its folder, at the page. */
function Library({ data, folderId: asked, view, open }: { data: AcademicData; folderId: string | null; view: View; open?: { id: string; page: number } | null }) {
  const openFile = open ? data.files.find((f) => f.id === open.id && f.status === 'ready') ?? null : null;
  const wanted = openFile ? openFile.folderId : asked;
  const { t, fmt } = useApp();
  const lectureName = useLectureLabel(data);
  const download = useDownload();
  const [query, setQuery] = useState<FileQuery>(EMPTY_QUERY);
  const q: FileQuery = view === 'favorites' ? { ...query, favorites: true } : query;
  const own = view === 'folders' || view === 'courses' || view === 'favorites';
  const searching = own && view !== 'courses' && (view === 'favorites' || queryActive(q));
  // Q-45 (a): the student's saved public items show in her search too
  const savedHits = useMemo(() => (searching && view !== 'favorites' ? searchSaved(data.publicSaves, data.publicItems, q.text) : []), [searching, view, data.publicSaves, data.publicItems, q.text]);
  const [pubOpen, setPubOpen] = useState<PublicItem | null>(null);
  const results = useMemo(() => (searching ? searchFiles(data, q) : []), [searching, data, q]);
  const quota = data.storageQuota;
  // 13L: her plan's limits (the file limit is 10 MB on the free plan by default)
  const limits = useMyLimits();
  const free = useIsFree();
  const libraryOn = useFreeTool('library');
  const maxFile = limits?.fileMax ?? 52428800;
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
  const opened = useRef('');
  useEffect(() => {
    if (!open || !openFile || opened.current === `${open.id}/${open.page}`) return;
    opened.current = `${open.id}/${open.page}`;
    setDialog({ kind: 'preview', file: openFile, page: open.page });
  }, [open, openFile]);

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
    const plan = planUploads(picked.map((f) => ({ name: f.name, size: f.size })), [...files.map((f) => f.name), ...folders.map((f) => f.name)], used, quota, maxFile);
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
      try {
        await uploadOne(u.file, p, folderId, (sent) => setU(u.key, { sent }), u.ctrl.signal);
        setU(u.key, { state: 'done', sent: u.size });
        ok += 1;
      } catch (e) {
        const aborted = e instanceof Error && e.message === 'aborted';
        const code = aborted ? undefined : toAcademicError(e).code;
        setU(u.key, { state: aborted ? 'cancelled' : 'error', error: code ? `server.${code}` : undefined });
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

  const pct = Math.min(100, Math.round((used / quota) * 1000) / 10);
  return (
    <>
      <PageHeader title={t('student.nav.library')} description={<>{t(`${LB}.desc`)} <HelpLink topic="library" /></>}
        actions={<>
          <Button icon="plus" onClick={() => setDialog({ kind: 'folder' })} disabledReason={writeReason ?? (canAddFolder(data.folders, folderId) ? undefined : t(`${LB}.v.depth`, { n: MAX_DEPTH }))} data-testid="add-folder">{t(`${LB}.newFolder`)}</Button>
          <Button variant="primary" icon="upload" onClick={() => picker.current?.click()} disabledReason={writeReason ?? (busy ? t(`${LB}.upload.busy`) : undefined)} data-testid="upload-open">{t(`${LB}.upload.button`)}</Button>
        </>} />
      <input ref={picker} type="file" multiple accept={ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={onPick} data-testid="upload-input" />

      <Card title={t(`${LB}.space.title`)} headingLevel={2} data-testid="library-space" data-used={used} data-quota={quota}>
        <Progress value={pct} label={t(`${LB}.space.title`)} tone={pct >= 90 ? 'gold' : 'brand'}
          valueText={t(`${LB}.space.line`, { used: formatBytes(used, locale), total: formatBytes(quota, locale) })} />
        {used > quota && <p className="lb-error st-small" role="alert" data-testid="space-over">{t(`${LB}.space.over`)}</p>}
        <p className="st-small st-muted">{t(`${LB}.space.line`, { used: formatBytes(used, locale), total: formatBytes(quota, locale) })} · {t(`${LB}.space.perFile`, { size: formatBytes(maxFile, locale) })}</p>
        {free && <div><a className="ui-btn ui-btn--secondary ui-btn--sm ui-btn-link" href="#app/subscription" data-testid="library-upgrade"><span className="ui-btn__label">{t('product.pricing.free.upgradeSpace')}</span></a> <WhyPaid /></div>}
      </Card>

      <nav className="lb-views" aria-label={t(`${LB}.views.label`)}>
        {(['folders', 'courses', 'favorites', 'public', 'saved'] as const).map((v) => (
          <a key={v} className={`ui-btn ui-btn--sm ui-btn-link ${view === v ? 'ui-btn--primary' : 'ui-btn--ghost'}`} aria-current={view === v ? 'page' : undefined}
            href={v === 'folders' ? appHref('library') : appHref('library', v)} data-testid={`view-${v}`}>
            <span className="ui-btn__label">{t(`${LB}.views.${v}`)}</span>
          </a>
        ))}
      </nav>
      {/* 13L (owner, 19:11): the official library is for subscribers only */}
      {!libraryOn && (view === 'public' || view === 'saved') && (
        <Card title={t('product.pricing.free.libraryTitle')} headingLevel={2} data-testid="library-paid-only">
          <p>{t('product.pricing.free.libraryDesc')}</p>
          <div className="st-mt"><a className="ui-btn ui-btn--primary ui-btn--sm ui-btn-link" href="#app/subscription"><span className="ui-btn__label">{t('product.pricing.free.upgrade')}</span></a> <WhyPaid /></div>
        </Card>
      )}
      {libraryOn && view === 'public' && <PublicView data={data} />}
      {libraryOn && view === 'saved' && <SavedView data={data} />}
      {own && view !== 'courses' && <SearchBar q={query} onChange={setQuery} tags={allTags(data.files)} hideFav={view === 'favorites'} />}
      {/* batch 3: the whole notebook (search, every course) */}
      {view === 'notebook' && <NotebookMoved />}
      {view === 'courses' && <ByCourseView data={data} lectureName={lectureName} onOpen={(f) => setDialog({ kind: 'preview', file: f })} />}
      {searching && <Results files={results} data={data} locale={locale} onOpen={(f) => setDialog({ kind: 'preview', file: f })} onDetails={(f) => setDialog({ kind: 'details', file: f })} onDownload={(f) => { void download(f); }} fav={view === 'favorites'} />}
      {searching && view === 'folders' && q.text.trim() && <ContentHits q={q.text} files={data.files} />}
      {savedHits.length > 0 && (
        <section className="st-stack" aria-labelledby="saved-hits-h" data-testid="saved-hits">
          <h2 id="saved-hits-h" className="st-section__title">{t(`${LB}.pub.inSearch`, { n: savedHits.length })}</h2>
          <ul className="lb-list">{savedHits.map((i) => <PublicRow key={i.id} item={i} data={data} onOpen={setPubOpen} />)}</ul>
        </section>
      )}
      <PublicPreviewDialog item={pubOpen} onClose={() => setPubOpen(null)} />
      {view === 'folders' && !searching && <>
      <TextIndexCard files={data.files} />
      <nav className="lb-crumbs" aria-label={t(`${LB}.crumbs`)} data-testid="library-crumbs">
        <ol>
          <li><a href={appHref('library')} aria-current={folderId === null ? 'page' : undefined}><Icon name="folder" size={16} /> {t(`${LB}.top`)}</a></li>
          {crumbs.map((c) => <li key={c.id}><a href={appHref('library', 'f', c.id)} aria-current={c.id === folderId ? 'page' : undefined}><bdi>{c.name}</bdi></a></li>)}
        </ol>
      </nav>
      {wanted && !folder && <p className="st-small st-muted" role="status">{t(`${LB}.folderGone`)}</p>}

      {uploads.length > 0 && <UploadList uploads={uploads} locale={locale} maxFile={maxFile} quota={quota} onCancel={(k) => { const u = uploads.find((x) => x.key === k); u?.ctrl.abort(); if (u?.state === 'waiting') setU(k, { state: 'cancelled' }); }}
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
                    {ready && linksOf(data.fileLinks, f.id).length > 0 && <Badge tone="brand">{t(`${LB}.linkCount`, { n: linksOf(data.fileLinks, f.id).length })}</Badge>}
                    <TagList tags={f.tags} />
                  </span>
                  <span className="lb-row__actions">
                    {ready && <FavoriteButton file={f} />}
                    {ready && <IconButton icon="settings" size="sm" label={t(`${LB}.details.open`)} disabledReason={writeReason} onClick={() => setDialog({ kind: 'details', file: f })} data-testid="file-details-open" />}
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
      </>}

      <NameDialog dialog={dialog} data={data} parentId={folderId} onClose={() => setDialog(null)} />
      <MoveDialog dialog={dialog} data={data} onClose={() => setDialog(null)} />
      <DeleteDialog dialog={dialog} data={data} onClose={() => setDialog(null)} />
      <FilePreviewDialog file={dialog?.kind === 'preview' ? dialog.file : null} page={dialog?.kind === 'preview' ? dialog.page : undefined} onClose={() => setDialog(null)} />
      <FileDetailsDialog file={dialog?.kind === 'details' ? dialog.file : null} data={data} lectureName={lectureName} onClose={() => setDialog(null)} />
    </>
  );
}

function UploadList({ uploads, locale, maxFile, quota, onCancel, onClear }: { uploads: Upload[]; locale: string; maxFile: number; quota: number; onCancel: (key: string) => void; onClear: () => void }) {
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
              {u.state === 'error' ? t(u.error?.startsWith('server.') ? `product.student.courses.errors.${u.error.slice(7)}` : `${LB}.upload.err.${u.error ?? 'type'}`, { size: formatBytes(maxFile, locale), total: formatBytes(quota, locale) }) : t(`${LB}.upload.state.${u.state}`)}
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
      // Phase 13A: to the bin (7 days); a folder takes its sub-folders and files along in one batch.
      if (file) await trashFiles([file.id]);
      else if (folder) await deleteFolder(folder.id);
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


// ------------------------------------------------------------------ Phase 6B: search, results, by course

const KINDS: FileKind[] = ['pdf', 'image', 'doc', 'slides', 'sheet', 'text', 'audio', 'video'];
function SearchBar({ q, onChange, tags, hideFav }: { q: FileQuery; onChange: (q: FileQuery) => void; tags: string[]; hideFav: boolean }) {
  const { t } = useApp();
  return (
    <div className="lb-search" role="search" data-testid="library-search">
      <TextField name="lib-search" type="search" label={t(`${LB}.search.label`)} hint={t(`${LB}.search.hint`)} value={q.text}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange({ ...q, text: e.target.value })} />
      <Select name="lib-kind" label={t(`${LB}.search.kind`)} value={q.kind} placeholder={t(`${LB}.search.anyKind`)}
        options={KINDS.map((k) => ({ value: k, label: t(`${LB}.kind.${k}`) }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ ...q, kind: e.target.value as FileKind | '' })} />
      <Select name="lib-tag-filter" label={t(`${LB}.search.tag`)} value={q.tag} placeholder={t(`${LB}.search.anyTag`)}
        options={tags.map((x) => ({ value: x, label: x }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ ...q, tag: e.target.value })} />
      <Select name="lib-sort" label={t(`${LB}.search.sort`)} value={q.sort}
        options={(['new', 'old', 'name', 'size'] as const).map((k) => ({ value: k, label: t(`${LB}.search.sortBy.${k}`) }))} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange({ ...q, sort: e.target.value as SortKey })} />
      {!hideFav && <label className="lb-check"><input type="checkbox" name="lib-favs" checked={q.favorites} onChange={(e: ChangeEvent<HTMLInputElement>) => onChange({ ...q, favorites: e.target.checked })} /> {t(`${LB}.search.favs`)}</label>}
      {queryActive(q) && <div className="lb-form-end"><Button size="sm" variant="ghost" onClick={() => onChange(EMPTY_QUERY)} data-testid="search-clear">{t(`${LB}.search.clear`)}</Button></div>}
    </div>
  );
}

function Results({ files, data, locale, onOpen, onDetails, onDownload, fav }: { files: LibFile[]; data: AcademicData; locale: string; onOpen: (f: LibFile) => void; onDetails: (f: LibFile) => void; onDownload: (f: LibFile) => void; fav: boolean }) {
  const { t, fmt } = useApp();
  const { writeReason } = useAcademic();
  return (
    <section className="st-stack" aria-labelledby="lb-results-h" data-testid="library-results" data-count={files.length}>
      <h2 id="lb-results-h" className="st-section__title" role="status">{t(fav ? `${LB}.fav.count` : `${LB}.search.count`, { n: files.length })}</h2>
      {files.length === 0 ? <EmptyState title={t(fav ? `${LB}.fav.empty` : `${LB}.search.none`)} description={t(fav ? `${LB}.fav.emptyDesc` : `${LB}.search.noneDesc`)} /> : (
        <ul className="lb-list">
          {files.map((f) => {
            const path = pathOf(data.folders, f.folderId).map((x) => x.name).join(' / ');
            return (
              <li key={f.id} className="lb-row" data-file={f.id}>
                <Icon name={KIND_ICON[kindOf(f.mimeType)]} size={20} />
                <button type="button" className="lb-row__name lb-row__open" onClick={() => onOpen(f)} data-testid="file-open"><bdi>{f.name}</bdi></button>
                <span className="lb-row__meta st-small st-muted">
                  <a href={f.folderId ? appHref('library', 'f', f.folderId) : appHref('library')} data-testid="file-place"><Icon name="folder" size={14} /> <bdi>{path || t(`${LB}.top`)}</bdi></a>
                  · {t(`${LB}.kind.${kindOf(f.mimeType)}`)} · <span dir="ltr">{formatBytes(f.sizeBytes, locale)}</span> · {formatDate(new Date(f.createdAt), fmt, 'short')}
                  {linksOf(data.fileLinks, f.id).length > 0 && <Badge tone="brand">{t(`${LB}.linkCount`, { n: linksOf(data.fileLinks, f.id).length })}</Badge>}
                  <TagList tags={f.tags} />
                </span>
                <span className="lb-row__actions">
                  <FavoriteButton file={f} />
                  <IconButton icon="settings" size="sm" label={t(`${LB}.details.open`)} disabledReason={writeReason} onClick={() => onDetails(f)} data-testid="file-details-open" />
                  <IconButton icon="download" size="sm" label={t(`${LB}.download`)} onClick={() => onDownload(f)} data-testid="file-download" />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Q-37 (a): specialization → course (its instructors) → lecture → files, from the links only. */
function ByCourseView({ data, lectureName, onOpen }: { data: AcademicData; lectureName: (id: string) => string; onOpen: (f: LibFile) => void }) {
  const { t } = useApp();
  const groups = byCourse(data);
  const loose = unlinkedFiles(data).length;
  const specName = (id: string | null) => (id ? data.specializations.find((x) => x.id === id)?.name ?? t(`${LB}.byCourse.noSpec`) : t(`${LB}.byCourse.noSpec`));
  const fileList = (list: LibFile[]) => (
    <ul className="lb-tree__files">
      {list.map((f) => <li key={f.id} data-file={f.id}><button type="button" className="lb-row__open" onClick={() => onOpen(f)} data-testid="file-open"><Icon name={KIND_ICON[kindOf(f.mimeType)]} size={16} /> <bdi>{f.name}</bdi></button></li>)}
    </ul>
  );
  return (
    <section className="st-stack" data-testid="library-by-course">
      <p className="st-small st-muted">{t(`${LB}.byCourse.desc`)}</p>
      {groups.length === 0 ? <EmptyState title={t(`${LB}.byCourse.empty`)} description={t(`${LB}.byCourse.emptyDesc`)} /> : groups.map((g) => (
        <Card key={g.specializationId ?? 'none'} title={specName(g.specializationId)} headingLevel={2} data-spec={g.specializationId ?? 'none'}>
          <div className="st-stack">
            {g.courses.map((cg) => {
              const c = data.courses.find((x) => x.id === cg.courseId)!;
              return (
                <details key={c.id} className="lb-tree" open data-course={c.id}>
                  <summary><strong><bdi>{c.name}</bdi></strong>{c.code && <span className="st-muted"> ({c.code})</span>}
                    {c.instructors.length > 0 && <span className="st-small st-muted"> · {t(`${LB}.byCourse.instructors`, { names: c.instructors.join('\u060C ') })}</span>}</summary>
                  {cg.files.length > 0 && <div className="lb-tree__group"><p className="st-small st-muted">{t(`${LB}.byCourse.courseFiles`)}</p>{fileList(cg.files)}</div>}
                  {cg.lectures.map((lg) => (
                    <div key={lg.lectureId} className="lb-tree__group" data-lecture={lg.lectureId}>
                      <p className="st-small"><a href={appHref('lectures', lg.lectureId)}><bdi>{lectureName(lg.lectureId)}</bdi></a></p>
                      {fileList(lg.files)}
                    </div>
                  ))}
                  {cg.others.length > 0 && <div className="lb-tree__group"><p className="st-small st-muted">{t(`${LB}.byCourse.others`)}</p>{fileList(cg.others)}</div>}
                </details>
              );
            })}
          </div>
        </Card>
      ))}
      {loose > 0 && <p className="st-small st-muted" data-testid="unlinked-count">{t(`${LB}.byCourse.unlinked`, { n: loose })}</p>}
    </section>
  );
}
