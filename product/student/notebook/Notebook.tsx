import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Modal, Select, TextArea, TextField, useToast } from '../../../src/components/ui';
import { appHref } from '../../../src/features/app/nav';
import { formatDate } from '../../../src/lib/format';
import { announceAcademicChange, useAcademic } from '../courses/AcademicProvider';
import {
  PAGE_BODY_MAX, addFileLink, createFolder, createPage, deletePage, loadNotebook, signedLink, toAcademicError, updatePage,
  type AcademicData, type LibFile, type NotebookPage,
} from '../courses/api';
import { Markdown } from '../assistant/Markdown';
import { lectureNumbers } from '../schedule/model';
import { useLectureName } from '../schedule/parts';
import { uploadOne } from '../library/upload';
import { IMAGE_LINE, insertAt, pieces, searchPages } from './model';
import { useOffline } from '../../offline/offline';
import './notebook.css';

/**
 * Batch 3 — the notebook (inspired by the owner's Lammah idea, our own design): pages of notes
 * per course or lecture, written in simple Markdown (headings, lists, **bold**, $equations$) with
 * pictures from her own files (B3-4 a: uploaded into her library, counted in her space). Free for
 * everyone (B3-6 a). Her own content: staff never see it. The assistant reads a page only when she picks
 * it with «use my notes» in the chat (B3-3 b). With the offline mode on, the last copy is read from the
 * device when there is no connection (writing needs one). Texts: product.student.notebook.*
 */
const N = 'product.student.notebook';
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const IMG_MAX = 8 * 1024 * 1024;

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; pages: NotebookPage[]; offline: boolean };

export function Notebook({ data, courseId = null, lectureId = null, full = false }: { data: AcademicData; courseId?: string | null; lectureId?: string | null; full?: boolean }) {
  const { t, fmt } = useApp();
  const toast = useToast();
  const { writeReason: academicReason } = useAcademic();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; title: string; body: string; courseId: string | null; lectureId: string | null } | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<string>(courseId ?? '');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<NotebookPage | null>(null);
  const lectureName = useLectureName();
  const numbers = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);

  const read = useCallback(async () => {
    try { const r = await loadNotebook(); setLoad({ status: 'ready', ...r }); } catch { setLoad((l) => (l.status === 'ready' ? l : { status: 'error' })); }
  }, []);

  const offline = load.status === 'ready' && load.offline;
  // batch 3 (owner 2026-12-01): pages are written offline too — they wait and are sent with a connection
  const writeReason = academicReason;
  const { waiting } = useOffline();
  // what waited was sent (or a new change waits): read again, so the real ids and versions show
  useEffect(() => { void read(); }, [waiting.size, read]);
  const all = load.status === 'ready' ? load.pages : [];
  const mine = useMemo(() => {
    let l = all;
    if (lectureId) l = l.filter((p) => p.lectureId === lectureId);
    else if (filter) l = l.filter((p) => p.courseId === filter);
    if (q.trim()) l = searchPages(l, q);
    return [...l].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  }, [all, lectureId, filter, q]);
  const page = mine.find((p) => p.id === sel) ?? (full ? null : mine[0] ?? null);
  const courseName = (id: string | null) => (id ? data.courses.find((c) => c.id === id)?.name ?? '' : '');
  const lectureLabel = (id: string | null) => { const l = id ? data.lectures.find((x) => x.id === id) : undefined; return l ? lectureName(l, numbers.get(l.id)) : ''; };

  const startNew = () => setEditing({ id: null, title: '', body: '', courseId: lectureId ? data.lectures.find((l) => l.id === lectureId)?.courseId ?? courseId : (filter || courseId), lectureId });
  const save = async () => {
    if (!editing || busy) return;
    if (!editing.title.trim()) { toast.show(t(`${N}.titleRequired`), 'error'); return; }
    setBusy(true);
    try {
      let id = editing.id;
      if (id) await updatePage(id, { title: editing.title, body: editing.body, courseId: editing.courseId, lectureId: editing.lectureId });
      else id = (await createPage({ title: editing.title, body: editing.body, courseId: editing.courseId, lectureId: editing.lectureId })).id;
      setSel(id); setEditing(null);
      toast.show(t(`${N}.saved`), 'success');
      await read();
    } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
    finally { setBusy(false); }
  };
  const pin = async (p: NotebookPage) => {
    try { await updatePage(p.id, { pinned: !p.pinned }); await read(); } catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };
  const remove = async () => {
    if (!confirm) return;
    try { await deletePage(confirm.id); setSel(null); setConfirm(null); toast.show(t(`${N}.deleted`), 'success'); await read(); }
    catch (e) { toast.show(t(`product.student.courses.errors.${toAcademicError(e).code}`), 'error'); }
  };

  const body = (
    <div className={`nb${full ? ' nb--full' : ''}`} data-testid="notebook" data-count={mine.length} data-offline={offline}>
      {offline && <p className="pc-banner" role="note" data-testid="notebook-offline">{t(`${N}.offline`)}</p>}
      {load.status === 'loading' && <p className="st-small st-muted">{t(`${N}.loading`)}</p>}
      {load.status === 'error' && <p className="ui-field__error" role="alert">{t(`${N}.loadFailed`)}</p>}
      {load.status === 'ready' && (editing ? (
        <PageEditor data={data} draft={editing} setDraft={setEditing} busy={busy} writeReason={writeReason} offline={offline} onSave={() => { void save(); }} onCancel={() => setEditing(null)} />
      ) : (
        <div className="nb-grid">
          <aside className="nb-side" aria-label={t(`${N}.pages`)}>
            <div className="nb-side__head">
              <Button size="sm" variant="primary" icon="plus" disabledReason={writeReason} onClick={startNew} data-testid="notebook-new">{t(`${N}.new`)}</Button>
            </div>
            {full && (
              <>
                <TextField name="notebook-search" label={t(`${N}.search`)} value={q} onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.currentTarget.value)} data-testid="notebook-search" />
                <Select name="notebook-course" label={t(`${N}.course`)} value={filter} onChange={(e: ChangeEvent<HTMLSelectElement>) => setFilter(e.currentTarget.value)}
                  options={[{ value: '', label: t(`${N}.allCourses`) }, ...data.courses.filter((c) => !c.archivedAt).map((c) => ({ value: c.id, label: c.name }))]} />
              </>
            )}
            {mine.length === 0 ? <p className="st-small st-muted" data-testid="notebook-empty">{q ? t(`${N}.noHits`) : t(`${N}.empty`)}</p> : (
              <ul className="nb-list">
                {mine.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="nb-item" aria-current={page?.id === p.id ? 'true' : undefined} onClick={() => setSel(p.id)} data-testid="notebook-item" data-id={p.id}>
                      <span className="nb-item__title" dir="auto">{p.pinned && <span aria-label={t(`${N}.pinned`)}>📌 </span>}{p.title}</span>
                      {waiting.has(p.id) && <span className="st-small st-muted" data-testid="notebook-waiting">⏳ {t(`${N}.waiting`)}</span>}
                      <span className="nb-item__meta st-small st-muted">{[courseName(p.courseId), formatDate(new Date(p.updatedAt), fmt, 'short')].filter(Boolean).join(' · ')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
          <section className="nb-page" aria-live="polite">
            {page ? (
              <article data-testid="notebook-page" data-id={page.id}>
                <header className="nb-page__head">
                  <h3 className="nb-page__title" dir="auto">{page.title}</h3>
                  <p className="st-small st-muted">
                    {page.courseId && <Badge tone="brand">{courseName(page.courseId)}</Badge>} {page.lectureId && <span>{lectureLabel(page.lectureId)}</span>}
                    {' · '}{t(`${N}.updated`, { date: formatDate(new Date(page.updatedAt), fmt) })}
                  </p>
                </header>
                <PageBody body={page.body} files={data.files} />
                <div className="as-actions">
                  <Button size="sm" icon="edit" disabledReason={writeReason} onClick={() => setEditing({ id: page.id, title: page.title, body: page.body, courseId: page.courseId, lectureId: page.lectureId })} data-testid="notebook-edit">{t(`${N}.edit`)}</Button>
                  <Button size="sm" variant="ghost" disabledReason={writeReason} onClick={() => { void pin(page); }} data-testid="notebook-pin">{page.pinned ? t(`${N}.unpin`) : t(`${N}.pin`)}</Button>
                  <Button size="sm" variant="ghost" icon="trash" disabledReason={writeReason} onClick={() => setConfirm(page)} data-testid="notebook-delete">{t(`${N}.delete`)}</Button>
                </div>
              </article>
            ) : mine.length > 0 && <p className="st-small st-muted">{t(`${N}.pick`)}</p>}
          </section>
        </div>
      ))}
      <Modal open={Boolean(confirm)} onClose={() => setConfirm(null)} title={t(`${N}.deleteTitle`)}
        footer={<><Button onClick={() => setConfirm(null)}>{t(`${N}.cancel`)}</Button><Button variant="danger" onClick={() => { void remove(); }} data-testid="notebook-delete-confirm">{t(`${N}.delete`)}</Button></>}>
        <p>{t(`${N}.deleteDesc`)}</p>
      </Modal>
    </div>
  );
  if (full) return body;
  return <Card title={t(`${N}.title`)} headingLevel={2} data-testid="notebook-card" actions={<a className="st-small" href={appHref('notebook')}>{t(`${N}.openAll`)}</a>}>{body}</Card>;
}

/** The page: Markdown, and each picture line drawn from her file (a short-lived signed link). */
export function PageBody({ body, files }: { body: string; files: LibFile[] }) {
  const parts = useMemo(() => pieces(body), [body]);
  if (!body.trim()) return <p className="st-small st-muted">…</p>;
  return (
    <div className="nb-body">
      {parts.map((p, i) => (p.k === 'img'
        ? <NoteImage key={i} file={files.find((f) => f.id === p.fileId) ?? null} alt={p.alt} />
        : <Markdown key={i} text={p.text} />))}
    </div>
  );
}

function NoteImage({ file, alt }: { file: LibFile | null; alt: string }) {
  const { t } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setUrl(null); setFailed(false);
    if (!file) return undefined;
    signedLink(file, false).then((u) => { if (alive) setUrl(u); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [file]);
  if (!file || failed) return <p className="nb-img nb-img--gone st-small st-muted" data-testid="notebook-img-gone">🖼️ {t(`${N}.imageGone`)}</p>;
  return <figure className="nb-img" data-testid="notebook-img">{url ? <img src={url} alt={alt || file.name} loading="lazy" /> : <span className="st-small st-muted">…</span>}{alt && <figcaption className="st-small st-muted">{alt}</figcaption>}</figure>;
}

type Draft = { id: string | null; title: string; body: string; courseId: string | null; lectureId: string | null };

function PageEditor({ data, draft, setDraft, busy, writeReason, offline, onSave, onCancel }: {
  data: AcademicData; draft: Draft; setDraft: (d: Draft | null) => void; busy: boolean; writeReason?: string; offline: boolean; onSave: () => void; onCancel: () => void;
}) {
  const { t } = useApp();
  const toast = useToast();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState(false);
  const lectureName = useLectureName();
  const numbers = useMemo(() => lectureNumbers(data.lectures), [data.lectures]);
  const lectures = draft.courseId ? data.lectures.filter((l) => l.courseId === draft.courseId && !l.cancelledAt).sort((a, b) => a.startsAt.localeCompare(b.startsAt)) : [];
  const put = (snippet: string, wrapSel = false) => {
    const el = area.current;
    const start = el?.selectionStart ?? draft.body.length; const end = el?.selectionEnd ?? start;
    const next = insertAt(draft.body, start, end, snippet, wrapSel);
    setDraft({ ...draft, body: next.text.slice(0, PAGE_BODY_MAX) });
    window.requestAnimationFrame(() => { if (el) { el.focus(); el.setSelectionRange(next.caret, next.caret); } });
  };
  const addImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!IMG_TYPES.includes(f.type)) { toast.show(t(`${N}.imageType`), 'error'); return; }
    if (f.size > IMG_MAX) { toast.show(t(`${N}.imageBig`), 'error'); return; }
    setUploading(true);
    try {
      const folderName = t(`${N}.folder`);
      const folder = data.folders.find((x) => x.parentId === null && x.name === folderName) ?? await createFolder(null, folderName);
      const file = await uploadOne(f, { name: f.name, mime: f.type, size: f.size }, folder.id, () => {}, new AbortController().signal);
      if (draft.lectureId) await addFileLink(file.id, 'lecture', draft.lectureId).catch(() => {});
      else if (draft.courseId) await addFileLink(file.id, 'course', draft.courseId).catch(() => {});
      announceAcademicChange();
      put(`\n${IMAGE_LINE(f.name.replace(/[[\]()]/g, ' ').slice(0, 60), file.id)}\n`);
    } catch (err) { toast.show(t(`product.student.courses.errors.${toAcademicError(err).code}`), 'error'); }
    finally { setUploading(false); }
  };
  const TOOLS: Array<{ k: string; snip: string; wrap?: boolean }> = [
    { k: 'h', snip: '\n## ' }, { k: 'list', snip: '\n- ' }, { k: 'num', snip: '\n1. ' }, { k: 'bold', snip: '**', wrap: true },
    { k: 'math', snip: '$', wrap: true }, { k: 'block', snip: '\n$$\n\n$$\n' }, { k: 'quote', snip: '\n> ' },
  ];
  return (
    <div className="nb-edit" data-testid="notebook-editor">
      <TextField name="notebook-title" label={t(`${N}.titleLabel`)} maxLength={200} value={draft.title} onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, title: e.currentTarget.value })} data-testid="notebook-title" />
      <div className="nb-edit__row">
        <Select name="notebook-page-course" label={t(`${N}.course`)} value={draft.courseId ?? ''}
          options={[{ value: '', label: t(`${N}.noCourse`) }, ...data.courses.filter((c) => !c.archivedAt).map((c) => ({ value: c.id, label: c.name }))]}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setDraft({ ...draft, courseId: e.currentTarget.value || null, lectureId: null })} />
        <Select name="notebook-page-lecture" label={t(`${N}.lecture`)} value={draft.lectureId ?? ''} disabledReason={draft.courseId ? undefined : t(`${N}.courseFirst`)}
          options={[{ value: '', label: t(`${N}.noLecture`) }, ...lectures.map((l) => ({ value: l.id, label: lectureName(l, numbers.get(l.id)) }))]}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => setDraft({ ...draft, lectureId: e.currentTarget.value || null })} />
      </div>
      <div className="nb-tools" role="toolbar" aria-label={t(`${N}.tools`)}>
        {TOOLS.map((x) => <button key={x.k} type="button" className="nb-tool" onClick={() => put(x.snip, x.wrap)} title={t(`${N}.tool.${x.k}`)} data-testid={`notebook-tool-${x.k}`}>{t(`${N}.toolIcon.${x.k}`)}</button>)}
        <button type="button" className="nb-tool" disabled={uploading || Boolean(writeReason) || offline} onClick={() => picker.current?.click()} title={offline ? t(`${N}.imageOffline`) : t(`${N}.tool.image`)} data-testid="notebook-tool-image">🖼️ {uploading ? t(`${N}.uploading`) : t(`${N}.tool.image`)}</button>
        <input ref={picker} type="file" accept={IMG_TYPES.join(',')} className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => { void addImage(e); }} data-testid="notebook-image-input" />
        <button type="button" className="nb-tool" aria-pressed={preview} onClick={() => setPreview((p) => !p)} data-testid="notebook-preview">{preview ? t(`${N}.write`) : t(`${N}.preview`)}</button>
      </div>
      {preview ? <div className="nb-preview"><PageBody body={draft.body} files={data.files} /></div> : (
        <TextArea ref={area} name="notebook-body" label={t(`${N}.body`)} className="nb-edit__body" rows={16} dir="auto" maxLength={PAGE_BODY_MAX} value={draft.body}
          onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setDraft({ ...draft, body: e.currentTarget.value })} data-testid="notebook-body" />
      )}
      <p className="st-small st-muted">{t(`${N}.mdHint`)}</p>
      <div className="as-actions">
        <Button variant="primary" icon="check" loading={busy} disabledReason={writeReason ?? (uploading ? t(`${N}.uploading`) : undefined)} onClick={onSave} data-testid="notebook-save">{t(`${N}.save`)}</Button>
        <Button variant="ghost" onClick={onCancel}>{t(`${N}.cancel`)}</Button>
      </div>
    </div>
  );
}
