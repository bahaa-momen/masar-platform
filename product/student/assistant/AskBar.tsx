import { useApp } from '../../../src/i18n/I18nProvider';
import { appHref } from '../../../src/features/app/nav';
import { useAssistantVisible } from './visibility';

/**
 * 14B (plan: phase 14) — the assistant inside the pages: a small bar of buttons on a course, a lecture,
 * an exam, a task or the home page. Each button opens the assistant with the question already written
 * (and her file attached when there is one), or opens «cards / quiz me» on the right source. Nothing is
 * sent before she lands there: the assistant page sends it, with the usual consent, limits and coins.
 * Hidden while the owner keeps the assistant off (11H). Texts: product.student.assistant.bar.*
 */
const B = 'product.student.assistant.bar';

/** «Ask the assistant»: the question (and a file) opened in the conversation. light = a small question (Haiku, no coins). */
export function askHref(text: string, fileId: string | null = null, light = false): string {
  return appHref('assistant', 'ask', fileId ?? '-', light ? '1' : '0', text);
}
/** «Cards / quiz me» on a file or on a lecture's notes, made at once in the second tab. */
export function makeHref(what: 'cards' | 'questions', kind: 'file' | 'lecture', id: string): string {
  return appHref('assistant', 'make', what, kind, id);
}

export interface AskItem { key: string; label: string; href: string; icon?: string; hint?: string }

export function AskBar({ items, testid = 'ask-bar' }: { items: AskItem[]; testid?: string }) {
  const { t } = useApp();
  const on = useAssistantVisible();
  if (on !== true || !items.length) return null;
  return (
    <section className="as-askbar" aria-label={t(`${B}.label`)} data-testid={testid}>
      <span className="as-askbar__title" aria-hidden="true">✨ {t(`${B}.title`)}</span>
      <div className="as-askbar__items">
        {items.map((x) => (
          <a key={x.key} className="as-askbar__btn" href={x.href} data-testid={`ask-${x.key}`} title={x.hint}>
            {x.icon && <span aria-hidden="true">{x.icon}</span>} {x.label}
          </a>
        ))}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ the items of each page

type T = (k: string, p?: Record<string, string | number>) => string;
type FileLite = { id: string; mimeType: string; status: string; name: string };
const readableKind = (f: FileLite) => f.status === 'ready' && (f.mimeType === 'application/pdf' || /^image\/(png|jpeg|webp|gif)$/.test(f.mimeType) || f.mimeType.startsWith('text/')
  || /officedocument|msword|presentation/.test(f.mimeType));
/** The first file linked to a lecture (or a course) that the assistant can read: a PDF first. */
export function firstFile(files: FileLite[], links: Array<{ fileId: string; kind: string; targetId: string }>, kind: string, id: string): FileLite | null {
  const linked = links.filter((x) => x.kind === kind && x.targetId === id).map((x) => files.find((f) => f.id === x.fileId)).filter((f): f is FileLite => Boolean(f) && readableKind(f as FileLite));
  return linked.find((f) => f.mimeType === 'application/pdf') ?? linked[0] ?? null;
}

export function lectureAsk(t: T, l: { id: string; notes: string }, title: string, file: FileLite | null): AskItem[] {
  const out: AskItem[] = [];
  if (file) out.push({ key: 'explain', icon: '💡', label: t(`${B}.explainLecture`), href: askHref(t(`${B}.q.explainLecture`, { title }), file.id) });
  if (file || l.notes.trim()) {
    out.push({ key: 'cards', icon: '🃏', label: t(`${B}.cards`), href: makeHref('cards', file ? 'file' : 'lecture', file ? file.id : l.id) });
    out.push({ key: 'quiz', icon: '🎯', label: t(`${B}.quiz`), href: makeHref('questions', file ? 'file' : 'lecture', file ? file.id : l.id) });
  }
  if (!file) out.push({ key: 'ask', icon: '💬', label: t(`${B}.askLecture`), href: askHref(t(`${B}.q.askLecture`, { title })) });
  return out;
}
/** 14D: a mock exam on a course (the exam page opens the form with its course chosen). */
export const mockHref = (courseId: string): string => appHref('assistant', 'exam', 'course', courseId);
/** 14E / 14F: the camera on a mode (a timetable or a syllabus). */
export const cameraHref = (mode: 'question' | 'board' | 'timetable' | 'syllabus'): string => appHref('assistant', 'camera', mode);
export function examAsk(t: T, title: string, course: string, date: string, courseId?: string): AskItem[] {
  const out: AskItem[] = [{ key: 'prep', icon: '🎯', label: t(`${B}.prepExam`), href: askHref(t(`${B}.q.prepExam`, { title, course, date })) }];
  if (courseId) out.push({ key: 'mock', icon: '📝', label: t(`${B}.mockExam`), href: mockHref(courseId) });
  return out;
}
export function taskAsk(t: T, title: string, due: string): AskItem[] {
  return [{ key: 'split', icon: '🧩', label: t(`${B}.splitTask`), href: askHref(t(`${B}.q.splitTask`, { title, due }), null, true) }];
}
export function courseAsk(t: T, name: string, guideHref: string, file: FileLite | null, courseId?: string): AskItem[] {
  const out: AskItem[] = [
    { key: 'summary', icon: '📌', label: t(`${B}.courseSummary`), href: askHref(t(`${B}.q.courseSummary`, { name }), file?.id ?? null) },
    { key: 'guide', icon: '📘', label: t(`${B}.guide`), href: guideHref },
  ];
  if (courseId) out.push({ key: 'mock', icon: '📝', label: t(`${B}.mockExam`), href: mockHref(courseId) });
  out.push({ key: 'syllabus', icon: '📑', label: t(`${B}.syllabus`), href: cameraHref('syllabus') });
  return out;
}
