/**
 * Phase 11G — the readable view of the owner's exceptional access (D-05, built in 10D as raw rows).
 * Pure rules only: how the academic tables are grouped, which fields are shown first, and what kind
 * of value each one is. Nothing here reads or writes anything; the database still decides what the
 * owner may read and writes every read to the audit log.
 */
export type Row = Record<string, unknown>;
export type ValueKind = 'bool' | 'datetime' | 'date' | 'list' | 'json' | 'number' | 'course' | 'text';
export interface Cell { col: string; kind: ValueKind; value: unknown }
export interface CardView { title: string | null; main: Cell[]; more: Cell[] }

/** The sections of the picker, in the order the student's own menu has them. */
export const GROUPS: ReadonlyArray<{ id: string; tables: readonly string[] }> = [
  { id: 'study', tables: ['semesters', 'specializations', 'courses', 'timetable_entries', 'lectures', 'lecture_reviews'] },
  { id: 'work', tables: ['tasks', 'exams', 'calendar_events', 'recurrence_series', 'reminders', 'quick_notes', 'notebook_pages', 'uni_links'] },
  { id: 'plan', tables: ['weekly_plans', 'plan_items', 'semester_goals', 'study_sessions', 'session_pauses', 'study_rhythm', 'user_templates'] },
  { id: 'grades', tables: ['grading_systems', 'grade_components', 'course_results', 'gpa_targets', 'grade_scenarios'] },
  { id: 'library', tables: ['library_folders', 'files', 'file_links', 'file_texts', 'public_library_saves'] },
  { id: 'review', tables: ['flashcard_decks', 'flashcards', 'card_reviews', 'practice_questions', 'practice_attempts', 'attempt_answers'] },
  { id: 'assistant', tables: ['ai_conversations', 'ai_messages', 'ai_summaries', 'study_guides', 'mock_exams', 'mind_maps', 'ai_feedback', 'lecture_transcripts'] },
  { id: 'settings', tables: ['focus_settings', 'insight_settings', 'insight_responses', 'notification_settings', 'notification_states', 'personal_space', 'review_settings', 'reviews'] },
  // Phase 13A: what she deleted, for 7 days (the copies of the deleted rows are inside trash_rows)
  { id: 'bin', tables: ['trash_batches', 'trash_rows'] },
];
export const OTHER_GROUP = 'other';
/** Tables that have a name in the texts (product.admin.exceptional.tables.*). Any other shows its own name. */
export const KNOWN_TABLES: ReadonlySet<string> = new Set(GROUPS.flatMap((g) => g.tables));
/** Fields that have a name in the texts (product.admin.exceptional.cols.*). */
export const KNOWN_COLS: ReadonlySet<string> = new Set(["absence_limit", "active_seconds", "all_day", "answer", "answered_at", "answered_on", "archived_at", "attendance", "auto_continue", "back", "backlog_minutes", "body", "browser", "building", "calendar_view", "cancelled_at", "chosen", "code", "completed_at", "correct", "course_id", "created_at", "credits", "cycles", "daily_goal_minutes", "day", "day_minutes", "delivery", "description", "done", "done_at", "due_after", "due_at", "due_on", "duration_minutes", "ease", "end_time", "ended_at", "ends_at", "ends_on", "exam_days", "expected", "explanation", "finished_at", "focus_minutes", "freq", "from_page", "front", "hidden_at", "instructors", "interval_after", "interval_before", "interval_days", "interval_n", "is_current", "is_default", "is_favorite", "is_final", "keep_screen_on", "kind", "lapses", "last_rating", "last_reviewed_at", "lecture_ladder", "lecture_minutes", "location", "long_break_every", "long_break_minutes", "max_points", "max_score", "meeting_url", "mode", "motivation", "name", "new_per_day", "note", "notes", "number", "occurrences", "official_letter", "official_pass", "official_percent", "official_points", "options", "origin", "page_count", "paused_at", "planned_minutes", "prep_plan", "prior_hours", "prior_value", "priority", "prompt", "published_on", "question_count", "quiet_from", "quiet_on", "quiet_to", "rating", "read_at", "readiness", "recording_url", "remind_at", "reps", "rescheduled", "response", "result", "resumed_at", "retake", "review", "review_count", "review_due", "review_step", "review_weekday", "reviewed_at", "reviewed_on", "role", "room", "rounding", "rule_key", "scope", "score", "section", "sensitivity", "short_break_minutes", "show_tip", "show_verses", "size_bytes", "snoozed_until", "sound", "source", "source_page", "start_time", "started_at", "starts_at", "starts_on", "status", "step_after", "step_before", "studied_at", "study_factor", "study_status", "study_weekday", "subject", "tags", "target", "task_hours", "tasks_view", "title", "to_page", "topic", "topics", "truncated", "until_on", "valid_from", "valid_to", "was_new", "watched_at", "week_start", "weekday", "weekdays", "weekly_goal_minutes", "weekly_lectures", "weight"]);
/** Never shown: the student's own id repeats on every row. */
const HIDDEN: ReadonlySet<string> = new Set(['owner']);
/** Internal fields: under "all fields" with their stored names, never in the first view. */
const TECHNICAL: ReadonlySet<string> = new Set(["id", "actions", "added_items", "attempt_id", "boundaries", "card_id", "color", "conversation_id", "deck_id", "detached", "disabled", "event_id", "exam_id", "extractor", "file_id", "fingerprint", "folded_all", "folder_id", "grading_system_id", "home_hidden", "home_order", "icon", "item_id", "items", "key", "last_seen_at", "lecture_id", "makeup_of", "mime_type", "nav_order", "occurrence_on", "pages", "parent_id", "plan_id", "plan_item_id", "position", "question_id", "retake_of", "scores", "segment_started_at", "semester_id", "series_id", "session_id", "skipped", "source_file_id", "sources", "specialization_id", "storage_path", "task_id", "template", "time_zone", "timetable_entry_id", "updated_at"]);
const TITLE_COLS = ['title', 'name', 'front', 'prompt', 'body', 'note', 'motivation', 'rule_key'] as const;
export const TEXT_LIMIT = 1500;

/** The sections that have at least one of the tables the database offers; unknown tables go to "other". */
export function groupTables(tables: readonly string[]): Array<{ id: string; tables: string[] }> {
  const have = new Set(tables);
  const out = GROUPS.map((g) => ({ id: g.id, tables: g.tables.filter((x) => have.has(x)) })).filter((g) => g.tables.length > 0);
  const rest = tables.filter((x) => !KNOWN_TABLES.has(x));
  if (rest.length) out.push({ id: OTHER_GROUP, tables: [...rest].sort() });
  return out;
}
export const groupOf = (table: string): string => GROUPS.find((g) => g.tables.includes(table))?.id ?? OTHER_GROUP;

const isEmpty = (v: unknown): boolean => v == null || v === '' || (Array.isArray(v) && v.length === 0);
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function kindOf(col: string, v: unknown): ValueKind {
  if (col === 'course_id') return 'course';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return 'number';
  if (Array.isArray(v)) return v.every((x) => typeof x === 'string' || typeof x === 'number') ? 'list' : 'json';
  if (v !== null && typeof v === 'object') return 'json';
  if (typeof v === 'string' && DATE_TIME.test(v)) return 'datetime';
  if (typeof v === 'string' && DATE.test(v)) return 'date';
  return 'text';
}

/** Long texts are cut for the page (the database returned the whole text; nothing is hidden on purpose). */
export function clip(s: string, limit = TEXT_LIMIT): string {
  return s.length > limit ? `${s.slice(0, limit)}\u2026` : s;
}

/**
 * One record as a card: a heading (its title or name), the fields a person reads first, and the
 * internal ones kept under "all fields". Empty fields are left out of the first view.
 */
export function cardOf(row: Row): CardView {
  const titleCol = TITLE_COLS.find((c) => typeof row[c] === 'string' && (row[c] as string).trim() !== '');
  const main: Cell[] = [];
  const more: Cell[] = [];
  for (const [col, value] of Object.entries(row)) {
    if (HIDDEN.has(col)) continue;
    if (isEmpty(value)) continue;
    const cell: Cell = { col, kind: kindOf(col, value), value };
    if (TECHNICAL.has(col) || !KNOWN_COLS.has(col)) more.push(cell);
    else if (col !== titleCol) main.push(cell);
  }
  return { title: titleCol ? clip(String(row[titleCol]), 200) : null, main, more };
}

/** Whether the course names are needed to show these rows (a second, logged read of "courses"). */
export const needsCourses = (table: string, rows: readonly Row[]): boolean =>
  table !== 'courses' && rows.some((r) => typeof r.course_id === 'string' && r.course_id !== '');

export function courseNames(rows: readonly Row[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (typeof r.id !== 'string') continue;
    const name = typeof r.name === 'string' ? r.name : '';
    const code = typeof r.code === 'string' && r.code ? ` (${r.code})` : '';
    if (name) out[r.id] = `${name}${code}`;
  }
  return out;
}

export type WindowState = 'open' | 'closed' | 'expired';
export const windowState = (w: { closedAt: string | null; expiresAt: string }, now: Date): WindowState =>
  w.closedAt ? 'closed' : new Date(w.expiresAt).getTime() <= now.getTime() ? 'expired' : 'open';
