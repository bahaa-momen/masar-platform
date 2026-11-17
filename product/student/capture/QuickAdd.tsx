import { useId, useLayoutEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useApp } from '../../../src/i18n/I18nProvider';
import { Button, Menu, Modal, Select, TextArea, TextField, useToast } from '../../../src/components/ui';
import { useAccess } from '../../../src/features/app/common';
import { todayIn } from '../courses/model';
import { announceAcademicChange } from '../courses/AcademicProvider';
import { EXAM_KINDS, NOTE_BODY_MAX, createEvent, createExam, createLecture, createQuickNote, createTask, toAcademicError, zoneOf, type Delivery, type ExamKind } from '../courses/api';
import { linksFor, validateLecture, wallInstant } from '../schedule/model';
import { DeliveryFields } from '../schedule/online';
import { draftDue, eventRange, validateEvent, validateExam, validateTask } from '../planning/model';
import { useNotify } from '../notify/NotifyProvider';
import { ReminderDialog } from '../notify/parts';

/** Texts: product.student.capture.*; field errors: product.student.planning.v.* */
const Q = 'product.student.capture';
type Kind = 'task' | 'lecture' | 'exam' | 'reminder' | 'event' | 'idea';

/**
 * Phase 8B — quick capture (§24): the "+" of the top bar records a task, an exam date, a study
 * reminder, a personal appointment or an idea with the fewest fields — and (11H, decision A) one
 * lecture: course, title, day and time, how it is given and its link; the rest is completed later
 * on the item's own page. Open pages read their records again (announceAcademicChange).
 */
export function QuickAdd() {
  const { t } = useApp();
  const access = useAccess();
  const [kind, setKind] = useState<Kind | null>(null);
  const readOnly = access.state === 'readOnly';
  return (
    <div className="st-topbar__add" data-testid="quick-add">
      {readOnly
        ? <Button icon="plus" disabledReason={t('product.student.courses.readOnly')} data-testid="quick-add-locked">{t(`${Q}.add`)}</Button>
        : <Menu label={t(`${Q}.add`)} icon="plus" items={(['task', 'lecture', 'exam', 'reminder', 'event', 'idea'] as Kind[]).map((k) => ({
          id: k, label: t(`${Q}.kinds.${k}`), icon: k === 'task' ? 'tasks' : k === 'lecture' ? 'play' : k === 'exam' ? 'flag' : k === 'reminder' ? 'clock' : k === 'event' ? 'calendar' : 'edit', onSelect: () => setKind(k),
        }))} />}
      <QuickDialog kind={kind === 'reminder' ? null : kind} onClose={() => setKind(null)} />
      <ReminderDialog open={kind === 'reminder'} onClose={() => setKind(null)} target={null} />
    </div>
  );
}

interface Draft { title: string; courseId: string; examKind: ExamKind; date: string; time: string; end: string; body: string; delivery: Delivery; meetingUrl: string; recordingUrl: string }
const blank = (today: string): Draft => ({ title: '', courseId: '', examKind: 'midterm', date: today, time: '', end: '', body: '', delivery: 'in_person', meetingUrl: '', recordingUrl: '' });
/** 11H: a quick lecture lasts this long by default (the student changes it on the lecture's page). */
const QUICK_LECTURE_MINUTES = 60;

function QuickDialog({ kind, onClose }: { kind: Exclude<Kind, 'reminder'> | null; onClose: () => void }) {
  const { t, settings } = useApp();
  const toast = useToast();
  const { sources, refresh } = useNotify();
  const formId = useId();
  const zone = zoneOf(settings.timeZone);
  const [d, setD] = useState<Draft>(() => blank(todayIn(zone)));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // a task has no date until she gives one; an exam or an appointment starts on today
  useLayoutEffect(() => { if (kind) { setD({ ...blank(todayIn(zone)), date: kind === 'task' || kind === 'idea' ? '' : todayIn(zone) }); setTried(false); } }, [kind, zone]);
  const courses = (sources?.courses ?? []).filter((c) => !c.archivedAt).sort((a, b) => a.name.localeCompare(b.name));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const v = (k?: string) => (tried && k ? t(`product.student.planning.v.${k}`) : undefined);

  const taskErr = validateTask({ title: d.title, description: '', courseId: d.courseId, examId: '', dueDate: d.date, dueTime: d.time, priority: 'medium', status: 'todo' });
  const examErr = validateExam({ courseId: d.courseId, kind: d.examKind, title: d.title, date: d.date, time: d.time, duration: '', location: '', topics: '', prepPlan: '', readiness: '', notes: '' });
  const eventDraft = { kind: 'personal' as const, title: d.title, location: '', notes: '', allDay: false, startDate: d.date, startTime: d.time, endDate: '', endTime: d.end };
  const eventErr = validateEvent(eventDraft, false);
  const ideaErr = !d.body.trim() ? 'required' : d.body.length > NOTE_BODY_MAX ? 'tooLong' : undefined;
  const lectureErr = validateLecture({ courseId: d.courseId, date: d.date, time: d.time, duration: String(QUICK_LECTURE_MINUTES), title: d.title, number: '', topic: '', room: '',
    delivery: d.delivery, meetingUrl: d.meetingUrl, recordingUrl: d.recordingUrl });
  const errors: Record<string, string | undefined> = kind === 'task' ? taskErr : kind === 'lecture' ? lectureErr : kind === 'exam' ? examErr : kind === 'event' ? eventErr : { body: ideaErr };
  // lecture errors are worded by the schedule's texts
  const lv = (k?: string) => (tried && k ? t(`product.student.schedule.v.${k}`) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!kind || busy || Object.values(errors).some(Boolean)) return;
    setBusy(true);
    try {
      if (kind === 'task') {
        await createTask({ courseId: d.courseId || null, examId: null, title: d.title.trim(), description: '', ...draftDue({ dueDate: d.date, dueTime: d.time }, zone), timeZone: zone, priority: 'medium' });
      } else if (kind === 'lecture') {
        await createLecture({ courseId: d.courseId, number: null, title: d.title.trim(), topic: '', startsAt: wallInstant(d.date, d.time, zone).toISOString(),
          durationMinutes: QUICK_LECTURE_MINUTES, room: '', delivery: d.delivery, ...linksFor(d.delivery, d.meetingUrl, d.recordingUrl),
          publishedOn: d.delivery === 'recorded' ? d.date : null });
      } else if (kind === 'exam') {
        const startsAt = draftDue({ dueDate: d.date, dueTime: d.time }, zone).dueAt as string;
        await createExam({ courseId: d.courseId, kind: d.examKind, title: d.title.trim(), startsAt, durationMinutes: null, location: '', topics: '', prepPlan: '', readiness: null, notes: '' });
      } else if (kind === 'event') {
        await createEvent({ kind: 'personal', title: d.title.trim(), location: '', notes: '', ...eventRange(eventDraft, zone), allDay: false, timeZone: zone });
      } else {
        await createQuickNote(d.body);
      }
      toast.show(t(`${Q}.done.${kind}`), 'success');
      announceAcademicChange();
      void refresh();
      onClose();
    } catch (err) {
      toast.show(t(`product.student.courses.errors.${toAcademicError(err).code}`), 'error');
    }
    setBusy(false);
  };

  return (
    <Modal open={Boolean(kind)} onClose={onClose} title={kind ? t(`${Q}.titles.${kind}`) : ''}
      footer={<>
        <Button onClick={onClose}>{t(`${Q}.cancel`)}</Button>
        <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="quick-save">{t(`${Q}.save`)}</Button>
      </>}>
      <form id={formId} noValidate onSubmit={submit} className="st-stack" data-testid="quick-form" data-kind={kind ?? ''}>
        {kind === 'lecture' ? (
          <>
            <Select name="quick-course" required label={t(`${Q}.course`)} value={d.courseId} error={lv(errors.courseId)}
              options={[{ value: '', label: t(`${Q}.chooseCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
              onChange={(ev: ChangeEvent<HTMLSelectElement>) => { const id = ev.target.value; setD((x) => ({ ...x, courseId: id, delivery: courses.find((c) => c.id === id)?.delivery ?? x.delivery })); }} />
            <TextField name="quick-title" maxLength={200} label={t(`${Q}.lectureTitle`)} value={d.title} error={lv(errors.title)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
            <div className="nt-row">
              <TextField name="quick-date" type="date" dir="ltr" required label={t(`${Q}.date`)} value={d.date} error={lv(errors.date)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => set('date', ev.target.value)} />
              <TextField name="quick-time" type="time" dir="ltr" step={60} required label={t(`${Q}.time`)} value={d.time} error={lv(errors.time)}
                onChange={(ev: ChangeEvent<HTMLInputElement>) => set('time', ev.target.value)} />
            </div>
            <DeliveryFields prefix="quick" recorded delivery={d.delivery} meetingUrl={d.meetingUrl} recordingUrl={d.recordingUrl}
              errors={tried ? { meetingUrl: errors.meetingUrl, recordingUrl: errors.recordingUrl } : {}} hint=""
              onChange={(p) => setD((x) => ({ ...x, ...p }))} />
            <p className="st-small st-muted">{t(`${Q}.lectureLater`)}</p>
          </>
        ) : kind === 'idea' ? (
          <TextArea name="quick-body" rows={4} required maxLength={NOTE_BODY_MAX} label={t(`${Q}.body`)} hint={t(`${Q}.bodyHint`)} value={d.body}
            error={tried && ideaErr ? t(`product.student.planning.v.${ideaErr}`) : undefined} onChange={(ev: ChangeEvent<HTMLTextAreaElement>) => set('body', ev.target.value)} />
        ) : (
          <>
            {kind === 'exam' && (
              <Select name="quick-course" required label={t(`${Q}.course`)} value={d.courseId} error={v(errors.courseId)}
                options={[{ value: '', label: t(`${Q}.chooseCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
                onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
            )}
            <TextField name="quick-title" required={kind !== 'exam'} maxLength={200} label={t(kind === 'exam' ? `${Q}.examTitle` : `${Q}.title`)} value={d.title} error={v(errors.title)}
              onChange={(ev: ChangeEvent<HTMLInputElement>) => set('title', ev.target.value)} />
            {kind === 'exam' && (
              <Select name="quick-exam-kind" label={t(`${Q}.examKind`)} value={d.examKind}
                options={EXAM_KINDS.map((k) => ({ value: k, label: t(`product.student.exams.kind.${k}`) }))}
                onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('examKind', ev.target.value as ExamKind)} />
            )}
            {kind === 'task' && (
              <Select name="quick-course" label={t(`${Q}.courseOptional`)} value={d.courseId}
                options={[{ value: '', label: t(`${Q}.noCourse`) }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
                onChange={(ev: ChangeEvent<HTMLSelectElement>) => set('courseId', ev.target.value)} />
            )}
            <div className="nt-row">
              <TextField name="quick-date" type="date" dir="ltr" required={kind !== 'task'} label={t(kind === 'task' ? `${Q}.dueOptional` : `${Q}.date`)} value={d.date}
                error={v(kind === 'event' ? errors.startDate : kind === 'exam' ? errors.date : errors.dueDate)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('date', ev.target.value)} />
              <TextField name="quick-time" type="time" dir="ltr" step={60} required={kind !== 'task'} label={t(kind === 'event' ? `${Q}.from` : `${Q}.time`)} value={d.time}
                error={v(kind === 'event' ? errors.startTime : kind === 'exam' ? errors.time : errors.dueTime)} onChange={(ev: ChangeEvent<HTMLInputElement>) => set('time', ev.target.value)} />
              {kind === 'event' && (
                <TextField name="quick-end" type="time" dir="ltr" step={60} required label={t(`${Q}.to`)} value={d.end} error={v(errors.endTime ?? errors.endDate)}
                  onChange={(ev: ChangeEvent<HTMLInputElement>) => set('end', ev.target.value)} />
              )}
            </div>
            <p className="st-small st-muted">{t(`${Q}.later`)}</p>
          </>
        )}
      </form>
    </Modal>
  );
}
