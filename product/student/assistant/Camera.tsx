import { useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Badge, Button, Card, Checkbox, Select, TextField, useToast } from '../../../src/components/ui';
import { AcademicProvider, announceAcademicChange, useAcademic } from '../courses/AcademicProvider';
import { AcademicGate } from '../courses/parts';
import {
  AiError, createComponent, createCourse, createEntry, createExam, createLectures, createTask, readPhoto, saveGuide, streamPhoto, updateCourse, zoneOf,
  type AcademicData, type PhotoMode, type PhotoSource, type ReadSyllabus,
} from '../courses/api';
import { lecturesFor, wallInstant } from '../schedule/model';
import { draftDue } from '../planning/model';
import { Markdown } from './Markdown';
import { chatError } from './model';
import { courseKey, examKindOf, isFinalPart, newCourses, planTimetable, weightsOk, type SessionRow } from './importModel';

/**
 * 14E / 14F (plan: phase 14; P-6 a) — from the camera, and the syllabus. She takes or picks a picture (or,
 * for a timetable or a syllabus, one of her library files):
 *   question  — the question explained step by step (Sonnet, streamed, the coins of a chat);
 *   board     — a board or a page of notes turned into organised notes; she can keep them as a study guide;
 *   timetable — the sessions read into a PREVIEW (her course matched by code or name, already there,
 *               overlapping); she ticks what to add; new courses are created in her current semester;
 *               the lectures of the semester are made from today, as when she adds a slot by hand;
 *   syllabus  — for one of her courses: its code / instructor / credits, the grading parts (when they add
 *               up to 100 and the course has none yet), the exams and the deadlines — a preview; she ticks.
 * Nothing is added without her approval. The picture is shrunk in her browser (≤ 1600 px, JPEG) and sent
 * once; it is not stored. Texts: product.student.assistant.camera.*
 */
const K = 'product.student.assistant.camera';
const MODES: PhotoMode[] = ['question', 'board', 'timetable', 'syllabus'];
const READS = (m: string) => m === 'application/pdf' || /^image\/(png|jpeg|webp)$/.test(m) || m.startsWith('text/') || /officedocument|msword/.test(m);

export function CameraCard({ onUsed, mode }: { onUsed: () => void; mode?: PhotoMode | null }) {
  const { t } = useApp();
  return (
    <Card title={t(`${K}.title`)} headingLevel={2} data-testid="ai-camera">
      <AcademicProvider>
        <AcademicGate>{(data) => <Camera data={data} onUsed={onUsed} first={mode ?? 'question'} />}</AcademicGate>
      </AcademicProvider>
    </Card>
  );
}

/** The picture shrunk to ≤ 1600 px on its long side, as JPEG (quality 0.85), in base64. */
async function shrink(file: File): Promise<{ type: 'image/jpeg'; base64: string; url: string }> {
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('image')); i.src = url; });
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = c.toDataURL('image/jpeg', 0.85);
  return { type: 'image/jpeg', base64: data.slice(data.indexOf(',') + 1), url };
}

function Camera({ data, onUsed, first }: { data: AcademicData; onUsed: () => void; first: PhotoMode }) {
  const { t, settings } = useApp();
  const toast = useToast();
  const { writeReason } = useAcademic();
  const lang = settings.language === 'en' ? 'en' : 'ar';
  const [mode, setMode] = useState<PhotoMode>(first);
  const [pic, setPic] = useState<{ type: 'image/jpeg'; base64: string; url: string } | null>(null);
  const [fileId, setFileId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [md, setMd] = useState<string | null>(null);
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [unclear, setUnclear] = useState('');
  const [sy, setSy] = useState<ReadSyllabus | null>(null);
  const [syCourse, setSyCourse] = useState('');
  const stopper = useRef<AbortController | null>(null);
  const files = useMemo(() => data.files.filter((f) => f.status === 'ready' && READS(f.mimeType)).sort((a, b) => a.name.localeCompare(b.name)), [data.files]);
  const courses = data.courses.filter((c) => !c.archivedAt);
  const fileAllowed = mode === 'timetable' || mode === 'syllabus';

  const reset = () => { setMd(null); setRows(null); setSy(null); setErr(null); setUnclear(''); };
  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    reset();
    try { setPic(await shrink(f)); setFileId(''); } catch { setErr('image'); }
  };
  const source = (): PhotoSource | null => (pic ? { image: { type: pic.type, base64: pic.base64 } } : fileId && fileAllowed ? { file: { id: fileId, from: null, to: null } } : null);

  const go = async () => {
    const src = source();
    if (!src) { setErr('pick'); return; }
    reset(); setBusy(true);
    const ctrl = new AbortController(); stopper.current = ctrl;
    try {
      if (mode === 'question' || mode === 'board') {
        let w = ''; setMd('');
        const r = await streamPhoto({ mode, lang, note, ...src }, (x) => { w += x; setMd(w); }, ctrl.signal);
        setMd(r.body);
      } else if (mode === 'timetable') {
        const r = await readPhoto({ mode, lang, note, ...src }, ctrl.signal);
        setRows(planTimetable(r.entries, data.courses, data.timetable).map((x) => x));
        setUnclear(r.unclear);
      } else {
        const r = await readPhoto({ mode: 'syllabus', lang, note, ...src }, ctrl.signal);
        setSy(r); setUnclear(r.unclear);
        const id = courses.find((c) => courseKey(c.name) === courseKey(r.course.name) || (r.course.code && c.code === r.course.code))?.id ?? courses[0]?.id ?? '';
        setSyCourse(id);
      }
    } catch (e) { setErr(e instanceof AiError ? e.code : 'failed'); } finally { setBusy(false); stopper.current = null; onUsed(); }
  };

  return (
    <div className="as-camera" data-testid="camera" data-mode={mode}>
      <div className="as-chips" role="radiogroup" aria-label={t(`${K}.modeLabel`)}>
        {MODES.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className="as-chip" data-on={mode === m} onClick={() => { setMode(m); reset(); }} data-testid={`camera-mode-${m}`}>{t(`${K}.mode.${m}`)}</button>
        ))}
      </div>
      <p className="st-small">{t(`${K}.hint.${mode}`)}</p>
      <div className="as-camera-pick">
        <label className="as-camera-shot">
          <input type="file" accept="image/*" capture="environment" onChange={(e) => { void choose(e); }} data-testid="camera-input" />
          <span>{t(`${K}.take`)}</span>
        </label>
        <label className="as-camera-shot">
          <input type="file" accept="image/*" onChange={(e) => { void choose(e); }} data-testid="camera-gallery" />
          <span>{t(`${K}.gallery`)}</span>
        </label>
        {fileAllowed && files.length > 0 && (
          <Select label={t(`${K}.orFile`)} value={fileId} onChange={(e) => { setFileId(e.target.value); setPic(null); reset(); }} placeholder={t(`${K}.noFile`)}
            options={files.map((f) => ({ value: f.id, label: f.name }))} data-testid="camera-file" />
        )}
      </div>
      {pic && <img className="as-camera-preview" src={pic.url} alt={t(`${K}.previewAlt`)} data-testid="camera-preview" />}
      <TextField label={t(`${K}.note`)} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} hint={t(`${K}.noteHint`)} data-testid="camera-note" />
      <p className="st-small st-muted">{t(`${K}.cost`)}</p>
      <div className="as-actions">
        {busy ? <Button onClick={() => stopper.current?.abort()} data-testid="camera-stop">{t(`${K}.stop`)}</Button>
          : <Button variant="primary" onClick={() => { void go(); }} disabled={!source() || Boolean(writeReason)} disabledReason={writeReason} data-testid="camera-go">{t(`${K}.go.${mode}`)}</Button>}
      </div>
      {busy && <p role="status" className="as-writing" data-testid="camera-busy">{t(`${K}.working`)}</p>}
      {err && <p className="as-stop" role="alert" data-testid="camera-error" data-code={err}>{['pick', 'image', 'failed'].includes(err) ? t(`${K}.err.${err}`) : t(`product.student.assistant.chat.errors.${chatError(err)}`)}</p>}
      {unclear && <p className="st-small st-muted" data-testid="camera-unclear">{t(`${K}.unclear`, { text: unclear })}</p>}
      {md !== null && <Explained mode={mode} body={md} busy={busy} data={data} />}
      {rows && <TimetablePreview rows={rows} data={data} onDone={() => { setRows(null); toast.show(t(`${K}.tt.added`), 'success'); }} />}
      {sy && <SyllabusPreview sy={sy} data={data} courseId={syCourse} onCourse={setSyCourse} onDone={() => { setSy(null); toast.show(t(`${K}.sy.added`), 'success'); }} />}
    </div>
  );
}

function Explained({ mode, body, busy, data }: { mode: PhotoMode; body: string; busy: boolean; data: AcademicData }) {
  const { t } = useApp();
  const toast = useToast();
  const courses = data.courses.filter((c) => !c.archivedAt);
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '');
  const [saved, setSaved] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(body); toast.show(t(`${K}.copied`), 'success'); } catch { toast.show(t(`${K}.copyFailed`), 'error'); } };
  const keep = async () => {
    try {
      const title = (/^#\s+(.+)$/m.exec(body)?.[1] ?? t(`${K}.notesTitle`)).slice(0, 200);
      await saveGuide({ courseId: courseId || null, lectureId: null, title, body, sources: [{ kind: 'photo', name: t(`${K}.photoSource`) }], model: null });
      setSaved(true); toast.show(t(`${K}.kept`), 'success');
    } catch { toast.show(t(`${K}.keepFailed`), 'error'); }
  };
  return (
    <div className="as-camera-out" data-testid="camera-answer">
      <Markdown text={body} />
      {!busy && body && (
        <div className="as-actions">
          <Button size="sm" onClick={() => { void copy(); }} data-testid="camera-copy">{t(`${K}.copy`)}</Button>
          {mode === 'board' && courses.length > 0 && <>
            <Select label={t(`${K}.keepIn`)} value={courseId} onChange={(e) => setCourseId(e.target.value)} options={courses.map((c) => ({ value: c.id, label: c.name }))} />
            <Button size="sm" variant="primary" disabled={saved} onClick={() => { void keep(); }} data-testid="camera-keep">{t(saved ? `${K}.keptBtn` : `${K}.keep`)}</Button>
          </>}
        </div>
      )}
    </div>
  );
}

function TimetablePreview({ rows, data, onDone }: { rows: SessionRow[]; data: AcademicData; onDone: () => void }) {
  const { t, settings } = useApp();
  const { act, today } = useAcademic();
  const [on, setOn] = useState<Set<string>>(new Set(rows.filter((r) => !r.exists).map((r) => r.key)));
  const [busy, setBusy] = useState(false);
  const semester = data.semesters.find((s) => s.isCurrent) ?? null;
  const picked = rows.filter((r) => on.has(r.key));
  const fresh = newCourses(picked);
  const zone = zoneOf(settings.timeZone);
  const name = (r: SessionRow) => (r.courseId ? data.courses.find((c) => c.id === r.courseId)?.name ?? r.course : r.course);
  const add = async () => {
    if (!semester) return;
    setBusy(true);
    const code = await act(async () => {
      const ids = new Map<string, string>();
      for (const c of fresh) {
        const made = await createCourse({ semesterId: semester.id, specializationId: null, name: c.name.slice(0, 120), code: c.code.slice(0, 30), section: '', instructors: c.instructor ? [c.instructor.slice(0, 120)] : [],
          description: '', credits: 0, color: 'brand', icon: 'book', status: 'in_progress' });
        ids.set(courseKey(c.name), made.id);
      }
      for (const r of picked) {
        const courseId = r.courseId ?? ids.get(courseKey(r.course));
        if (!courseId) continue;
        const saved = await createEntry({ courseId, weekday: r.weekday, startTime: r.start, endTime: r.end, timeZone: zone, kind: r.kind, room: r.room.slice(0, 60), section: '', notes: '', delivery: 'in_person', meetingUrl: '' });
        await createLectures(lecturesFor(saved, semester, [], today));
      }
    }, t(`${K}.tt.added`));
    setBusy(false);
    if (!code) { announceAcademicChange(); onDone(); }
  };
  return (
    <div className="as-camera-out" data-testid="tt-preview">
      <h3>{t(`${K}.tt.title`, { n: rows.length })}</h3>
      {!semester && <p className="as-stop" data-testid="tt-nosemester">{t(`${K}.tt.noSemester`)}</p>}
      <ul className="as-import-list">
        {rows.map((r) => (
          <li key={r.key} data-testid="tt-row" data-exists={r.exists}>
            <Checkbox label={`${name(r)} — ${t(`student.weekdays.long.${r.weekday}`)} ${r.start}–${r.end}${r.room ? ` · ${r.room}` : ''}`} checked={on.has(r.key)} disabled={r.exists}
              onChange={() => setOn((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })} />
            {r.exists && <Badge>{t(`${K}.tt.exists`)}</Badge>}
            {!r.exists && !r.courseId && <Badge tone="gold">{t(`${K}.tt.newCourse`)}</Badge>}
            {r.clash && <Badge tone="warning">{t(`${K}.tt.clash`)}</Badge>}
          </li>
        ))}
      </ul>
      {fresh.length > 0 && <p className="st-small" data-testid="tt-fresh">{t(`${K}.tt.fresh`, { names: fresh.map((c) => c.name).join(t(`${K}.sep`)) })}</p>}
      <p className="st-small st-muted">{t(`${K}.tt.lectures`)}</p>
      <div className="as-actions"><Button variant="primary" loading={busy} disabled={!picked.length || !semester} onClick={() => { void add(); }} data-testid="tt-add">{t(`${K}.tt.add`, { n: picked.length })}</Button></div>
    </div>
  );
}

function SyllabusPreview({ sy, data, courseId, onCourse, onDone }: { sy: ReadSyllabus; data: AcademicData; courseId: string; onCourse: (id: string) => void; onDone: () => void }) {
  const { t, settings } = useApp();
  const { act } = useAcademic();
  const course = data.courses.find((c) => c.id === courseId);
  const zone = zoneOf(settings.timeZone);
  const hasParts = data.components.some((c) => c.courseId === courseId);
  const partsOk = sy.grading.length > 0 && weightsOk(sy.grading) && !hasParts;
  const [info, setInfo] = useState(true);
  const [parts, setParts] = useState(partsOk);
  const [ex, setEx] = useState<Set<number>>(new Set(sy.exams.map((e, i) => (e.date ? i : -1)).filter((i) => i >= 0)));
  const [dl, setDl] = useState<Set<number>>(new Set(sy.deadlines.map((d, i) => (d.due ? i : -1)).filter((i) => i >= 0)));
  const [busy, setBusy] = useState(false);
  const flip = (s: Set<number>, i: number, set: (x: Set<number>) => void) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); set(n); };
  const infoChanges = course ? {
    ...(sy.course.code && !course.code ? { code: sy.course.code.slice(0, 30) } : {}),
    ...(sy.course.instructor && !course.instructors.length ? { instructors: [sy.course.instructor.slice(0, 120)] } : {}),
    ...(sy.course.credits && !course.credits ? { credits: sy.course.credits } : {}),
  } : {};
  const add = async () => {
    if (!course) return;
    setBusy(true);
    const code = await act(async () => {
      if (info && Object.keys(infoChanges).length) await updateCourse(course.id, infoChanges);
      if (parts && partsOk) {
        let pos = 0;
        for (const g of sy.grading) await createComponent({ courseId: course.id, name: g.name.slice(0, 80), weight: g.weight, maxScore: 100, score: null, expected: false, isFinal: isFinalPart(g.name), position: pos++ });
      }
      for (const i of ex) {
        const e = sy.exams[i];
        if (!e?.date) continue;
        await createExam({ courseId: course.id, kind: examKindOf(e.kind), title: e.title.slice(0, 200), startsAt: wallInstant(e.date, e.time ?? '09:00', zone).toISOString(), durationMinutes: null, location: '', topics: '', prepPlan: '', readiness: null, notes: '' });
      }
      for (const i of dl) {
        const d = sy.deadlines[i];
        if (!d?.due) continue;
        await createTask({ courseId: course.id, examId: null, title: d.title.slice(0, 200), description: d.weight ? `${d.weight}%` : '', ...draftDue({ dueDate: d.due, dueTime: '' }, zone), timeZone: zone, priority: 'medium' });
      }
    }, t(`${K}.sy.added`));
    setBusy(false);
    if (!code) { announceAcademicChange(); onDone(); }
  };
  const count = (info && Object.keys(infoChanges).length ? 1 : 0) + (parts && partsOk ? sy.grading.length : 0) + ex.size + dl.size;
  return (
    <div className="as-camera-out" data-testid="sy-preview">
      <h3>{t(`${K}.sy.title`, { name: sy.course.name || '—' })}</h3>
      <Select label={t(`${K}.sy.course`)} value={courseId} onChange={(e) => onCourse(e.target.value)} options={data.courses.filter((c) => !c.archivedAt).map((c) => ({ value: c.id, label: c.name }))} data-testid="sy-course" />
      {Object.keys(infoChanges).length > 0 && <Checkbox label={t(`${K}.sy.info`, { what: [sy.course.code, sy.course.instructor, sy.course.credits ? String(sy.course.credits) : ''].filter(Boolean).join(' · ') })} checked={info} onChange={() => setInfo(!info)} data-testid="sy-info" />}
      {sy.grading.length > 0 && (
        <div data-testid="sy-grading">
          <h4>{t(`${K}.sy.grading`)}</h4>
          <ul className="as-import-list">{sy.grading.map((g, i) => <li key={i}>{g.name} — {g.weight}%</li>)}</ul>
          {partsOk ? <Checkbox label={t(`${K}.sy.addParts`)} checked={parts} onChange={() => setParts(!parts)} data-testid="sy-parts" />
            : <p className="st-small st-muted" data-testid="sy-parts-why">{t(hasParts ? `${K}.sy.hasParts` : `${K}.sy.weights`)}</p>}
        </div>
      )}
      {sy.exams.length > 0 && (
        <div><h4>{t(`${K}.sy.exams`)}</h4>
          <ul className="as-import-list">{sy.exams.map((e, i) => (
            <li key={i} data-testid="sy-exam">
              <Checkbox label={`${e.title}${e.date ? ` — ${e.date}${e.time ? ` ${e.time}` : ''}` : ''}${e.weight ? ` · ${e.weight}%` : ''}`} checked={ex.has(i)} disabled={!e.date} onChange={() => flip(ex, i, setEx)} />
              {!e.date && <Badge tone="warning">{t(`${K}.sy.noDate`)}</Badge>}
            </li>
          ))}</ul>
        </div>
      )}
      {sy.deadlines.length > 0 && (
        <div><h4>{t(`${K}.sy.deadlines`)}</h4>
          <ul className="as-import-list">{sy.deadlines.map((d, i) => (
            <li key={i} data-testid="sy-deadline">
              <Checkbox label={`${d.title}${d.due ? ` — ${d.due}` : ''}${d.weight ? ` · ${d.weight}%` : ''}`} checked={dl.has(i)} disabled={!d.due} onChange={() => flip(dl, i, setDl)} />
              {!d.due && <Badge tone="warning">{t(`${K}.sy.noDate`)}</Badge>}
            </li>
          ))}</ul>
        </div>
      )}
      {sy.topics.length > 0 && <details><summary>{t(`${K}.sy.topics`, { n: sy.topics.length })}</summary><ul className="as-import-list">{sy.topics.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
      <div className="as-actions"><Button variant="primary" loading={busy} disabled={!course || !count} onClick={() => { void add(); }} data-testid="sy-add">{t(`${K}.sy.add`, { n: count })}</Button></div>
    </div>
  );
}
