import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OutLangNote } from './OutLangNote';
import { createPortal } from 'react-dom';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Modal, TextArea, TextField, useToast } from '../../../src/components/ui';
import { appHref } from '../../../src/features/app/nav';
import { formatDate, formatNumber } from '../../../src/lib/format';
import { useAcademic } from '../courses/AcademicProvider';
import { AiError, deleteGuide, loadGuides, saveGuide, streamGuide, updateGuide, type AcademicData, type StudyGuide } from '../courses/api';
import { Markdown } from './Markdown';
import { chatError } from './model';
import { useAssistantVisible } from './visibility';
import { Rate, useRatings } from './Rate';

/**
 * 14C (plan: phase 14, P-3 a) — the study guide of a course or a lecture. The
 * assistant (Sonnet, the coins of a summary) builds it from up to 3 of the files linked to the course
 * or its lectures (read as they are: pictures and diagrams too) and the lecture's notes; it is written
 * before her eyes, then kept in her account (her own content: staff never see it). She reads it, edits
 * it, prints it or saves it as PDF (the browser's print), builds it again, or deletes it.
 * Texts: product.student.assistant.guide.*
 */
const G = 'product.student.assistant.guide';
const MAX_FILES = 3;
const READABLE = (m: string) => m === 'application/pdf' || /^image\/(png|jpeg|webp|gif)$/.test(m) || m.startsWith('text/') || /officedocument|msword|presentation/.test(m);

export function GuidePanel({ data, courseId, lectureId }: { data: AcademicData; courseId: string; lectureId?: string }) {
  const { t, fmt, settings } = useApp();
  const toast = useToast();
  const { writeReason } = useAcademic();
  const on = useAssistantVisible();
  const course = data.courses.find((c) => c.id === courseId);
  const lecture = lectureId ? data.lectures.find((l) => l.id === lectureId) : undefined;
  const [list, setList] = useState<StudyGuide[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState(true);
  const [title, setTitle] = useState('');
  const [outLang, setOutLang] = useState<'same' | 'ar' | 'en'>(settings.language === 'en' ? 'en' : 'ar');
  const [note, setNote] = useState('');
  const [live, setLive] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [building, setBuilding] = useState(false);
  const stopper = useRef<AbortController | null>(null);

  /** The files she may build from: linked to the lecture, or to the course and its lectures. */
  const files = useMemo(() => {
    const lectureIds = new Set(lectureId ? [lectureId] : data.lectures.filter((l) => l.courseId === courseId).map((l) => l.id));
    const ids = new Set(data.fileLinks.filter((x) => (lectureId ? x.kind === 'lecture' && x.targetId === lectureId : (x.kind === 'course' && x.targetId === courseId) || (x.kind === 'lecture' && lectureIds.has(x.targetId)))).map((x) => x.fileId));
    return data.files.filter((f) => ids.has(f.id) && f.status === 'ready' && READABLE(f.mimeType)).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.fileLinks, data.files, data.lectures, courseId, lectureId]);
  const hasNotes = Boolean(lecture?.notes.trim());

  const read = useCallback(async () => {
    try { const l = await loadGuides(lectureId ? { lectureId } : { courseId }); setList(l); setSel((s) => s ?? l[0]?.id ?? null); } catch { setList([]); }
  }, [courseId, lectureId]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => { setPicked(new Set(files.slice(0, MAX_FILES).map((f) => f.id))); }, [files]);
  useEffect(() => { setTitle(t(`${G}.defaultTitle`, { name: lecture?.title || course?.name || '' })); }, [course?.name, lecture?.title, t]);

  const ratings = useRatings('guide', useMemo(() => (list ?? []).map((g) => g.id), [list]));
  if (on !== true) return null;
  const guide = list?.find((g) => g.id === sel) ?? null;

  const build = async (again?: StudyGuide) => {
    const chosen = again ? (again.sources.filter((x) => x.kind === 'file' && x.id).map((x) => x.id as string)) : [...picked];
    const withNotes = again ? again.sources.some((x) => x.kind === 'lecture') : notes && hasNotes;
    if (!chosen.length && !withNotes) { setErr('pickSource'); return; }
    setErr(null); setBusy(true); setLive('');
    const ctrl = new AbortController(); stopper.current = ctrl;
    let written = '';
    try {
      const r = await streamGuide({ title: (again?.title ?? title).trim() || t(`${G}.defaultTitle`, { name: '' }), lang: settings.language === 'en' ? 'en' : 'ar', outLang, note,
        lectureId: withNotes && lectureId ? lectureId : null, files: chosen.slice(0, MAX_FILES).map((id) => ({ id, from: null, to: null })) },
      (x) => { written += x; setLive(written); }, ctrl.signal);
      if (again) {
        await updateGuide(again.id, { body: r.body, sources: r.sources, model: r.model });
        toast.show(t(`${G}.rebuilt`), 'success');
      } else {
        const g = await saveGuide({ courseId: course ? courseId : null, lectureId: lectureId ?? null, title: r.title, body: r.body, sources: r.sources, model: r.model });
        setSel(g.id);
        toast.show(t(`${G}.saved`), 'success');
      }
      if (r.truncated) toast.show(t(`${G}.truncated`), 'success');
      setBuilding(false);
      await read();
    } catch (e) {
      setErr(e instanceof AiError ? e.code : 'unreachable');
    } finally { setBusy(false); setLive(null); stopper.current = null; }
  };
  const saveEdit = async () => {
    if (!guide || !editing) return;
    if (!editing.title.trim() || !editing.body.trim()) { setErr('empty'); return; }
    try { await updateGuide(guide.id, { title: editing.title, body: editing.body }); setEditing(null); setErr(null); toast.show(t(`${G}.edited`), 'success'); await read(); }
    catch { toast.show(t(`${G}.failed`), 'error'); }
  };
  const remove = async () => {
    if (!guide) return;
    try { await deleteGuide(guide.id); setSel(null); setConfirm(false); toast.show(t(`${G}.deleted`), 'success'); await read(); }
    catch { toast.show(t(`${G}.failed`), 'error'); }
  };
  // 14A-3: the guide printed / saved as PDF from a designed print-only copy under <body> (the 13I report's
  // way: .rp-print-root is the only thing a print shows), mounted only while printing.
  const [printing, setPrinting] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!printing) return undefined;
    const el = document.createElement('div');
    el.className = 'rp-print-root gd-print-root';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    setHost(el);
    const done = () => { setPrinting(false); };
    window.addEventListener('afterprint', done);
    const go = window.setTimeout(() => { window.print(); }, 50);
    const safety = window.setTimeout(done, 120000);
    return () => { window.clearTimeout(go); window.clearTimeout(safety); window.removeEventListener('afterprint', done); el.remove(); setHost(null); };
  }, [printing]);
  const print = () => setPrinting(true);

  return (
    <Card title={t(`${G}.title`)} headingLevel={2} data-testid="guide-panel" data-count={list?.length ?? 0}>
      <div className="gd">
        {list && list.length > 1 && (
          <div className="gd-tabs" role="tablist" aria-label={t(`${G}.list`)}>
            {list.map((g) => <button key={g.id} type="button" role="tab" aria-selected={g.id === sel} className="gd-tab" onClick={() => { setSel(g.id); setEditing(null); }}>{g.title}</button>)}
          </div>
        )}
        {live !== null ? (
          <div className="gd-doc" data-live="true" data-testid="guide-live">
            <Markdown text={live || '…'} />
            <p className="st-small st-muted as-typing" role="status">{t(`${G}.writing`)}</p>
            <div className="as-actions"><Button onClick={() => stopper.current?.abort()} data-testid="guide-stop">{t('product.student.assistant.chat.stop')}</Button></div>
          </div>
        ) : guide && !building ? (
          editing ? (
            <div className="gd-edit">
              <TextField name="guide-title" label={t(`${G}.titleLabel`)} maxLength={200} value={editing.title} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = e.currentTarget.value; setEditing((x) => x && { ...x, title: v }); }} />
              <TextArea name="guide-body" label={t(`${G}.body`)} rows={18} maxLength={60000} dir="auto" value={editing.body} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => { const v = e.currentTarget.value; setEditing((x) => x && { ...x, body: v }); }} />
              <p className="st-small st-muted">{t(`${G}.mdHint`)}</p>
              <div className="as-actions">
                <Button variant="primary" onClick={() => { void saveEdit(); }} data-testid="guide-save-edit">{t(`${G}.save`)}</Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>{t(`${G}.cancel`)}</Button>
              </div>
            </div>
          ) : (
            <>
              <div className="gd-doc" data-testid="guide-doc">
                <Markdown text={guide.body} />
              </div>
              {host && createPortal(<GuidePaper guide={guide} course={course?.name ?? ''} />, host)}
              <p className="st-small st-muted">
                <Badge tone="gold">{t('product.student.assistant.chat.generated')}</Badge>{' '}
                {t(`${G}.meta`, { date: formatDate(new Date(guide.updatedAt), fmt), n: formatNumber(guide.sources.length, fmt) })}
                {guide.sources.length > 0 && <> · {guide.sources.map((x) => x.name).filter(Boolean).join(t('student.common.listSep'))}</>}
              </p>
              <Rate feature="guide" target={guide.id} initial={ratings.get(guide.id) ?? null} />
              <div className="as-actions">
                <Button icon="download" onClick={print} data-testid="guide-print">{t(`${G}.print`)}</Button>
                <Button icon="edit" disabledReason={writeReason} onClick={() => setEditing({ title: guide.title, body: guide.body })} data-testid="guide-edit">{t(`${G}.edit`)}</Button>
                <Button icon="spark" disabledReason={writeReason ?? (busy ? t(`${G}.writing`) : undefined)} onClick={() => { void build(guide); }} data-testid="guide-rebuild">{t(`${G}.rebuild`)}</Button>
                <Button icon="plus" variant="ghost" disabledReason={writeReason} onClick={() => setBuilding(true)} data-testid="guide-new">{t(`${G}.new`)}</Button>
                <Button icon="trash" variant="ghost" disabledReason={writeReason} onClick={() => setConfirm(true)} data-testid="guide-delete">{t(`${G}.delete`)}</Button>
              </div>
            </>
          )
        ) : (
          <div className="gd-build" data-testid="guide-build">
            <p className="st-small">{t(`${G}.desc`)}</p>
            <TextField name="guide-new-title" label={t(`${G}.titleLabel`)} maxLength={200} value={title} onChange={(e: ChangeEvent<HTMLInputElement>) => setTitle(e.currentTarget.value)} />
            {files.length > 0 ? (
              <fieldset className="gd-sources">
                <legend className="ui-field__label">{t(`${G}.sources`, { n: MAX_FILES })}</legend>
                {files.map((f) => (
                  <Checkbox key={f.id} name={`guide-file-${f.id}`} label={f.name} checked={picked.has(f.id)}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const v = e.currentTarget.checked;
                      setPicked((s) => { const x = new Set(s); if (v) { if (x.size < MAX_FILES) x.add(f.id); } else x.delete(f.id); return x; });
                    }} />
                ))}
              </fieldset>
            ) : <p className="st-small st-muted">{t(`${G}.noFiles`)} <a href={appHref('library')}>{t(`${G}.toLibrary`)}</a></p>}
            {hasNotes && <Checkbox name="guide-notes" label={t(`${G}.useNotes`)} checked={notes} onChange={(e: ChangeEvent<HTMLInputElement>) => setNotes(e.currentTarget.checked)} />}
            <OutLangNote outLang={outLang} setOutLang={setOutLang} note={note} setNote={setNote} prefix="guide" />
            <p className="st-small st-muted">{t(`${G}.cost`)}</p>
            <div className="as-actions">
              <Button variant="primary" icon="spark" loading={busy} disabledReason={writeReason ?? ((files.length || hasNotes) ? undefined : t(`${G}.noSource`))} onClick={() => { void build(); }} data-testid="guide-build-run">{t(`${G}.build`)}</Button>
              {guide && <Button variant="ghost" onClick={() => setBuilding(false)}>{t(`${G}.cancel`)}</Button>}
            </div>
          </div>
        )}
        {err && <p className="as-stop" role="alert" data-testid="guide-error" data-code={err}>{err === 'pickSource' ? t(`${G}.pickSource`) : err === 'empty' ? t(`${G}.empty`) : t(`product.student.assistant.chat.errors.${chatError(err)}`)}</p>}
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title={t(`${G}.deleteTitle`)}
        footer={<><Button onClick={() => setConfirm(false)}>{t(`${G}.cancel`)}</Button><Button variant="danger" onClick={() => { void remove(); }} data-testid="guide-delete-confirm">{t(`${G}.delete`)}</Button></>}>
        <p>{t(`${G}.deleteDesc`)}</p>
      </Modal>
    </Card>
  );
}

/** 14A-3: the designed paper of a guide (fixed light colours, A4): a title band, the guide, a footer. */
function GuidePaper({ guide, course }: { guide: StudyGuide; course: string }) {
  const { t, fmt } = useApp();
  const P = `${G}.paper`;
  return (
    <article className="gd-paper" data-testid="guide-paper">
      <header className="gd-paper__head">
        <p className="gd-paper__kicker">{t(`${P}.kicker`)}</p>
        <h1 className="gd-paper__title">{guide.title}</h1>
        <dl className="gd-paper__meta">
          {course && <div><dt>{t(`${P}.course`)}</dt><dd>{course}</dd></div>}
          <div><dt>{t(`${P}.date`)}</dt><dd>{formatDate(new Date(guide.updatedAt), fmt)}</dd></div>
          {guide.sources.length > 0 && <div><dt>{t(`${P}.sources`)}</dt><dd>{guide.sources.map((x) => x.name).filter(Boolean).join(t('student.common.listSep'))}</dd></div>}
        </dl>
      </header>
      <Markdown text={guide.body.replace(/^\s*#\s+[^\n]*\n/, '')} className="gd-paper__body" />
      <footer className="gd-paper__foot">{t(`${P}.footer`)}</footer>
    </article>
  );
}
