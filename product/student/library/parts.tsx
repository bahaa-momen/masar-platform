import { KeepFileButton } from '../../offline/OfflineUi';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, IconButton, Modal, Select, TextField, useToast } from '../../../src/components/ui';
import { Icon } from '../../../src/components/icons/Icon';
import { appHref } from '../../../src/features/app/nav';
import { useAcademic } from '../courses/AcademicProvider';
import { useAssistantVisible } from '../assistant/visibility';
import {
  AcademicError, addFileLink, fileText, removeFileLink, signedLink, toAcademicError, updateFile,
  type AcademicData, type FileLink, type LibFile, type LinkKind,
} from '../courses/api';
import { ACCEPT, TAG_SUGGESTIONS, kindOf, linksOf, planUploads, previewOf, tagError, usedBytes } from './model';
import { uploadOne } from './upload';
import '../../library/preview.css';

/** Texts: product.student.library.* */
export const LB = 'product.student.library';

/** Download under the file's own name, through a 5-minute signed link. */
export function useDownload() {
  const { t } = useApp();
  const toast = useToast();
  return async (f: LibFile) => {
    try {
      const url = await signedLink(f, true);
      const a = document.createElement('a');
      a.href = url; a.rel = 'noopener'; a.download = f.name;
      document.body.append(a); a.click(); a.remove();
    } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };
}

/** Q-40 (a): PDF, images, audio, video and text inside the site; the rest is downloaded. */
export function FilePreviewDialog({ file, onClose, page }: { file: LibFile | null; onClose: () => void; page?: number }) {
  const { t } = useApp();
  const download = useDownload();
  const kind = file ? previewOf(file.mimeType) : null;
  // 13N-C: "ask the assistant about this file" — only while the owner keeps it on (11H), for a PDF, a picture or a text
  const assistant = useAssistantVisible() === true && Boolean(file) && (kind === 'pdf' || kind === 'image' || kind === 'text');
  const [url, setUrl] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null); setText(null); setErr(null);
    if (!file || !kind) return;
    let live = true;
    (kind === 'text' ? fileText(file).then((b) => { if (live) setText(b); }) : signedLink(file, false).then((u) => { if (live) setUrl(u); }))
      .catch((e: unknown) => { if (live) setErr(t(`product.student.courses.errors.${(e instanceof AcademicError ? e : toAcademicError(e)).code}`)); });
    return () => { live = false; };
  }, [file, kind, t]);
  return (
    <Modal open={!!file} onClose={onClose} title={file?.name ?? ''}
      footer={<>
        <Button onClick={onClose}>{t(`${LB}.close`)}</Button>
        {file && <KeepFileButton file={{ id: file.id, name: file.name, mime: file.mimeType, size: file.sizeBytes, storagePath: file.storagePath }} />}
        {file && assistant && <Button icon="spark" onClick={() => { onClose(); window.location.hash = appHref('assistant', 'ask', file.id); }} data-testid="preview-ask">{t(`${LB}.askAssistant`)}</Button>}
        {file && <Button variant="primary" icon="download" onClick={() => { void download(file); }} data-testid="preview-download">{t(`${LB}.download`)}</Button>}
      </>}>
      <div className="lb-preview" data-testid="preview" data-kind={kind ?? 'none'}>
        {!kind && <p>{t(`${LB}.noPreview`)}</p>}
        {err && <p className="lb-error" role="alert">{err}</p>}
        {kind && !err && !url && text === null && <p className="st-muted" role="status">{t(`${LB}.loading`)}</p>}
        {url && kind === 'pdf' && <iframe src={page && page > 1 ? `${url}#page=${page}` : url} title={file?.name ?? ''} className="lb-preview__frame" data-testid="preview-pdf" data-page={page ?? 1} />}
        {url && kind === 'image' && <img src={url} alt={file?.name ?? ''} className="lb-preview__img" data-testid="preview-image" />}
        {url && kind === 'audio' && <audio src={url} controls className="lb-preview__media" data-testid="preview-audio" />}
        {url && kind === 'video' && <video src={url} controls className="lb-preview__media" data-testid="preview-video" />}
        {text !== null && <pre className="lb-preview__text" dir="auto" data-testid="preview-text">{text}</pre>}
      </div>
    </Modal>
  );
}

/** The star: adds / removes a file from the favourites. */
export function FavoriteButton({ file }: { file: LibFile }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const on = file.isFavorite;
  return (
    <IconButton icon="star" size="sm" label={t(on ? `${LB}.fav.remove` : `${LB}.fav.add`)} aria-pressed={on} disabledReason={writeReason}
      className={on ? 'lb-fav is-on' : 'lb-fav'} data-testid="file-fav" data-on={on}
      onClick={() => { void act(() => updateFile(file.id, { isFavorite: !on }), t(on ? `${LB}.fav.removed` : `${LB}.fav.added`)); }} />
  );
}

/** Tags of a file as small badges. */
export function TagList({ tags }: { tags: string[] }) {
  if (!tags.length) return null;
  return <span className="lb-tags" data-testid="file-tags">{tags.map((x) => <Badge key={x} tone="neutral"><bdi>{x}</bdi></Badge>)}</span>;
}

/** Name of what a link points to, and where it opens. */
export function useLinkLabel(data: AcademicData) {
  const { t } = useApp();
  return (l: Pick<FileLink, 'kind' | 'targetId'>): { label: string; href: string } => {
    if (l.kind === 'course') { const c = data.courses.find((x) => x.id === l.targetId); return { label: c ? `${c.name}${c.code ? ` (${c.code})` : ''}` : '—', href: appHref('courses', l.targetId, 'files') }; }
    if (l.kind === 'lecture') { const x = data.lectures.find((y) => y.id === l.targetId); const c = data.courses.find((y) => y.id === x?.courseId); return { label: `${x?.title || t(`${LB}.links.lecture`)}${c ? ` · ${c.name}` : ''}`, href: appHref('lectures', l.targetId) }; }
    if (l.kind === 'task') { const x = data.tasks.find((y) => y.id === l.targetId); return { label: x?.title ?? '—', href: appHref('tasks', l.targetId) }; }
    const x = data.exams.find((y) => y.id === l.targetId);
    return { label: x?.title ?? '—', href: appHref('exams', l.targetId) };
  };
}

/** Choices for a new link: every course, lecture, task and exam not linked yet. */
function linkOptions(data: AcademicData, kind: LinkKind, taken: Set<string>, lectureName: (id: string) => string): Array<{ value: string; label: string }> {
  const courseName = (id: string | null) => data.courses.find((c) => c.id === id)?.name ?? '';
  if (kind === 'course') return data.courses.filter((c) => !taken.has(c.id)).map((c) => ({ value: c.id, label: `${c.name}${c.code ? ` (${c.code})` : ''}` }));
  if (kind === 'lecture') return [...data.lectures].filter((l) => !taken.has(l.id) && !l.cancelledAt).sort((a, b) => b.startsAt.localeCompare(a.startsAt)).slice(0, 400)
    .map((l) => ({ value: l.id, label: `${lectureName(l.id)} · ${courseName(l.courseId)}` }));
  if (kind === 'task') return data.tasks.filter((x) => !taken.has(x.id) && !x.archivedAt).map((x) => ({ value: x.id, label: `${x.title}${x.courseId ? ` · ${courseName(x.courseId)}` : ''}` }));
  return data.exams.filter((x) => !taken.has(x.id)).map((x) => ({ value: x.id, label: `${x.title} · ${courseName(x.courseId)}` }));
}

/** Tags and links of one file (§20: 10 tags, 12 links). */
export function FileDetailsDialog({ file, data, onClose, lectureName }: { file: LibFile | null; data: AcademicData; onClose: () => void; lectureName: (id: string) => string }) {
  const { t } = useApp();
  const { act, writeReason } = useAcademic();
  const label = useLinkLabel(data);
  const [tag, setTag] = useState('');
  const [tagErr, setTagErr] = useState<string | undefined>(undefined);
  const [kind, setKind] = useState<LinkKind>('course');
  const [target, setTarget] = useState('');
  useEffect(() => { if (file) { setTag(''); setTagErr(undefined); setKind('course'); setTarget(''); } }, [file?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 7A fix: the tags being saved, until the reload shows them — a quick second add/remove builds on
  // them instead of the older list (which would silently drop the first change).
  const pending = useRef<string[] | null>(null);
  if (!file) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;
  const current = data.files.find((f) => f.id === file.id) ?? file;
  const links = linksOf(data.fileLinks, current.id);
  const taken = new Set(links.filter((l) => l.kind === kind).map((l) => l.targetId));
  const options = linkOptions(data, kind, taken, lectureName);
  const tagsNow = () => pending.current ?? current.tags;
  const saveTags = async (tags: string[]) => {
    pending.current = tags;
    const code = await act(() => updateFile(current.id, { tags }), t(`${LB}.tags.saved`));
    if (pending.current === tags) pending.current = null;
    return code;
  };
  const addTag = async (value: string, e?: FormEvent) => {
    e?.preventDefault();
    const err = tagError(value, tagsNow());
    if (err) { setTagErr(t(`${LB}.v.${err}`, { n: 10, max: 30 })); return; }
    setTagErr(undefined);
    const code = await saveTags([...tagsNow(), value.trim()]);
    // clear the field only if it still holds what was added (a suggestion click must not wipe what she is typing)
    if (!code) setTag((cur) => (cur.trim() === value.trim() ? '' : cur));
  };
  return (
    <Modal open onClose={onClose} title={t(`${LB}.details.title`, { name: current.name })}
      footer={<Button onClick={onClose} data-testid="details-close">{t(`${LB}.close`)}</Button>}>
      <div className="st-stack" data-testid="file-details" data-file={current.id}>
        <section className="st-stack" aria-labelledby="lb-tags-h">
          <h3 id="lb-tags-h" className="st-section__title">{t(`${LB}.tags.title`)}</h3>
          {current.tags.length === 0 ? <p className="st-small st-muted">{t(`${LB}.tags.none`)}</p> : (
            <ul className="lb-chips">
              {current.tags.map((x) => (
                <li key={x}><Badge tone="brand"><bdi>{x}</bdi></Badge>
                  <IconButton icon="x" size="sm" label={t(`${LB}.tags.remove`, { tag: x })} disabledReason={writeReason} data-testid="tag-remove"
                    onClick={() => { void saveTags(tagsNow().filter((y) => y !== x)); }} /></li>
              ))}
            </ul>
          )}
          <form className="pc-row" noValidate onSubmit={(e: FormEvent) => { void addTag(tag, e); }} data-testid="tag-form">
            <TextField name="lib-tag" label={t(`${LB}.tags.new`)} value={tag} maxLength={30} error={tagErr}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => setTag(ev.target.value)} />
            <div className="lb-form-end"><Button type="submit" icon="plus" disabledReason={writeReason} data-testid="tag-add">{t(`${LB}.tags.add`)}</Button></div>
          </form>
          <div className="lb-suggest">
            <span className="st-small st-muted">{t(`${LB}.tags.suggest`)}</span>
            {TAG_SUGGESTIONS.map((k) => t(`${LB}.tagSuggest.${k}`)).filter((x) => !current.tags.some((y) => y.toLowerCase() === x.toLowerCase())).map((x) => (
              <Button key={x} size="sm" variant="ghost" disabledReason={writeReason} onClick={() => { void addTag(x); }} data-testid="tag-suggest">{x}</Button>
            ))}
          </div>
        </section>
        <section className="st-stack" aria-labelledby="lb-links-h">
          <h3 id="lb-links-h" className="st-section__title">{t(`${LB}.links.title`)}</h3>
          {links.length === 0 ? <p className="st-small st-muted">{t(`${LB}.links.none`)}</p> : (
            <ul className="st-list">
              {links.map((l) => {
                const x = label(l);
                return (
                  <li key={l.id} className="st-list__row" data-link={l.id} data-link-kind={l.kind}>
                    <Badge tone="neutral">{t(`${LB}.links.${l.kind}`)}</Badge>
                    <a className="st-list__main" href={x.href}><bdi>{x.label}</bdi></a>
                    <IconButton icon="x" size="sm" label={t(`${LB}.links.remove`)} disabledReason={writeReason} data-testid="link-remove"
                      onClick={() => { void act(() => removeFileLink(l.id), t(`${LB}.links.removed`)); }} />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="pc-row">
            <Select name="lib-link-kind" label={t(`${LB}.links.kind`)} value={kind} options={(['course', 'lecture', 'task', 'exam'] as const).map((k) => ({ value: k, label: t(`${LB}.links.${k}`) }))}
              onChange={(ev: ChangeEvent<HTMLSelectElement>) => { setKind(ev.target.value as LinkKind); setTarget(''); }} />
            <Select name="lib-link-target" label={t(`${LB}.links.target`)} value={target} placeholder={t(`${LB}.links.choose`)} options={options}
              onChange={(ev: ChangeEvent<HTMLSelectElement>) => setTarget(ev.target.value)} />
            <div className="lb-form-end">
              <Button icon="plus" disabledReason={writeReason ?? (target ? (links.length >= 12 ? t(`${LB}.links.many`) : undefined) : t(`${LB}.links.choose`))} data-testid="link-add"
                onClick={() => { void act(() => addFileLink(current.id, kind, target), t(`${LB}.links.added`)).then((c) => { if (!c) setTarget(''); }); }}>{t(`${LB}.links.add`)}</Button>
            </div>
          </div>
        </section>
      </div>
    </Modal>
  );
}

/**
 * The files of one course, lecture, task or exam (on its page): open, download, unlink; attach a
 * file from the library; upload a new file (into the top of the library) and attach it.
 */
export function LinkedFiles({ data, kind, targetId }: { data: AcademicData; kind: LinkKind; targetId: string }) {
  const { t } = useApp();
  const { act, writeReason, reload } = useAcademic();
  const toast = useToast();
  const download = useDownload();
  const picker = useRef<HTMLInputElement | null>(null);
  const [preview, setPreview] = useState<LibFile | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const linked = useMemo(() => {
    const ids = new Set(data.fileLinks.filter((l) => l.kind === kind && l.targetId === targetId).map((l) => l.fileId));
    return data.files.filter((f) => ids.has(f.id) && f.status === 'ready').sort((a, b) => a.name.localeCompare(b.name, 'ar'))
      .map((f) => ({ file: f, link: data.fileLinks.find((l) => l.fileId === f.id && l.kind === kind && l.targetId === targetId) as FileLink }));
  }, [data.files, data.fileLinks, kind, targetId]);
  const choices = data.files.filter((f) => f.status === 'ready' && !linked.some((x) => x.file.id === f.id)).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
    .map((f) => ({ value: f.id, label: f.name }));
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || writeReason) return;
    const top = data.files.filter((f) => f.folderId === null).map((f) => f.name);
    const [p] = planUploads([{ name: file.name, size: file.size }], [...top, ...data.folders.filter((f) => f.parentId === null).map((f) => f.name)], usedBytes(data.files), data.storageQuota);
    if (!('name' in p)) { toast.show(t(`${LB}.upload.err.${p.error}`), 'error'); return; }
    setBusy(file.name);
    try {
      const row = await uploadOne(file, p, null, () => {}, new AbortController().signal);
      await addFileLink(row.id, kind, targetId);
      toast.show(t(`${LB}.attach.uploaded`, { name: row.name }), 'success');
    } catch (err) {
      toast.show(t(`product.student.courses.errors.${toAcademicError(err).code}`), 'error');
    } finally {
      setBusy(null);
      await reload().catch(() => {});
    }
  };
  return (
    <div className="st-stack" data-testid="linked-files" data-kind={kind}>
      {linked.length === 0 ? <p className="st-small st-muted">{t(`${LB}.attach.none`)}</p> : (
        <ul className="lb-list">
          {linked.map(({ file: f, link }) => (
            <li key={f.id} className="lb-row" data-file={f.id}>
              <Icon name="book" size={18} />
              <button type="button" className="lb-row__name lb-row__open" onClick={() => setPreview(f)} data-testid="file-open"><bdi>{f.name}</bdi></button>
              <span className="lb-row__meta st-small st-muted">{t(`${LB}.kind.${kindOf(f.mimeType)}`)}<TagList tags={f.tags} /></span>
              <span className="lb-row__actions">
                <IconButton icon="download" size="sm" label={t(`${LB}.download`)} onClick={() => { void download(f); }} data-testid="file-download" />
                <IconButton icon="x" size="sm" label={t(`${LB}.attach.unlink`)} disabledReason={writeReason} data-testid="file-unlink"
                  onClick={() => { void act(() => removeFileLink(link.id), t(`${LB}.links.removed`)); }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="pc-row">
        <Select name={`attach-${kind}`} label={t(`${LB}.attach.fromLibrary`)} value={pick} placeholder={t(`${LB}.attach.choose`)} options={choices}
          onChange={(ev: ChangeEvent<HTMLSelectElement>) => setPick(ev.target.value)} />
        <div className="lb-form-end">
          <Button icon="plus" disabledReason={writeReason ?? (pick ? undefined : t(`${LB}.attach.choose`))} data-testid="attach-add"
            onClick={() => { void act(() => addFileLink(pick, kind, targetId), t(`${LB}.links.added`)).then((c) => { if (!c) setPick(''); }); }}>{t(`${LB}.attach.add`)}</Button>
        </div>
      </div>
      <div className="pc-actions">
        <Button icon="upload" loading={!!busy} disabledReason={writeReason} onClick={() => picker.current?.click()} data-testid="attach-upload">{t(`${LB}.attach.upload`)}</Button>
        <a className="ui-btn ui-btn--ghost ui-btn--sm ui-btn-link" href={appHref('library')}><span className="ui-btn__label">{t(`${LB}.attach.openLibrary`)}</span></a>
        {busy && <span className="st-small st-muted" role="status">{t(`${LB}.upload.progress`, { name: busy })}</span>}
      </div>
      <input ref={picker} type="file" accept={ACCEPT} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e: ChangeEvent<HTMLInputElement>) => { void upload(e); }} data-testid="attach-input" />
      <FilePreviewDialog file={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
