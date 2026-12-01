/**
 * Phase 11B — pure rules of working offline (no browser objects; unit-tested in
 * tests/product/unit-offline.mjs). Decisions: Q-94 a (opt-in per device, wiped on sign-out, ends after
 * 14 days without a connection), Q-95 a (read what was loaded; write tasks and quick notes only),
 * Q-96 a (PDF and images, 200 MB), Q-97 a (never overwrite something newer: show both, the student picks).
 */
export const OFFLINE_DAYS = 14; // Q-94 a
export const FILES_LIMIT = 200 * 1024 * 1024; // Q-96 a
export const DAY_MS = 86400000;

/** The device copy is too old to be trusted: it is wiped and offline work is turned off. */
export const expired = (lastOnlineAt: number, now: number): boolean => now - lastOnlineAt > OFFLINE_DAYS * DAY_MS;
export const daysLeftOffline = (lastOnlineAt: number, now: number): number => Math.max(0, Math.ceil((lastOnlineAt + OFFLINE_DAYS * DAY_MS - now) / DAY_MS));

// ------------------------------------------------------------------ the outbox
export interface TaskFields {
  courseId?: string | null; examId?: string | null; detached?: boolean; title?: string; description?: string; dueAt?: string | null;
  allDay?: boolean; timeZone?: string; priority?: string; status?: string; archivedAt?: string | null;
}
export interface NoteFields { body?: string; taskId?: string | null }
/** Batch 3 (owner 2026-12-01): notebook pages are written offline too (pictures still need a connection). */
export interface PageFields { courseId?: string | null; lectureId?: string | null; title?: string; body?: string; pinned?: boolean }
export type Op =
  | { seq: number; kind: 'task.create'; tempId: string; input: TaskFields; at: string }
  | { seq: number; kind: 'task.update'; id: string; patch: TaskFields; base: string; at: string }
  | { seq: number; kind: 'note.create'; tempId: string; input: NoteFields; at: string }
  | { seq: number; kind: 'note.update'; id: string; patch: NoteFields; base: string; at: string }
  | { seq: number; kind: 'page.create'; tempId: string; input: PageFields; at: string }
  | { seq: number; kind: 'page.update'; id: string; patch: PageFields; base: string; at: string };
/** Why an op is not waiting any more but could not be applied either. */
export type Problem = 'conflict' | 'gone' | 'refused';
export type StoredOp = Op & { problem?: Problem; server?: Record<string, unknown> | null };
export type NewOp =
  | { kind: 'task.create'; tempId: string; input: TaskFields; at: string }
  | { kind: 'task.update'; id: string; patch: TaskFields; base: string; at: string }
  | { kind: 'note.create'; tempId: string; input: NoteFields; at: string }
  | { kind: 'note.update'; id: string; patch: NoteFields; base: string; at: string }
  | { kind: 'page.create'; tempId: string; input: PageFields; at: string }
  | { kind: 'page.update'; id: string; patch: PageFields; base: string; at: string };

export const TEMP_PREFIX = 'local-';
export const isTemp = (id: string): boolean => id.startsWith(TEMP_PREFIX);

/**
 * Adds a change to the outbox. Changes to the same record are merged into ONE op, keeping the first
 * `base` (the version the student actually saw) — otherwise the second edit would "conflict" with
 * the student's own first edit. A change to a record that was itself created offline goes into its
 * create op. Ops that already have a problem are left alone (the student is deciding about them).
 * Returns the new outbox (ops keep their order; `nextSeq` numbers a new one).
 */
export function enqueue(outbox: readonly StoredOp[], op: NewOp, nextSeq: number): StoredOp[] {
  const out = outbox.map((o) => ({ ...o }));
  if (op.kind === 'task.update' || op.kind === 'note.update' || op.kind === 'page.update') {
    const family = op.kind.split('.')[0];
    const create = out.find((o) => !o.problem && 'tempId' in o && o.tempId === op.id && o.kind === `${family}.create`);
    if (create && 'input' in create) {
      create.input = { ...create.input, ...op.patch } as TaskFields & NoteFields & PageFields;
      return out;
    }
    const same = out.find((o) => !o.problem && o.kind === op.kind && 'id' in o && o.id === op.id);
    if (same && 'patch' in same) {
      same.patch = { ...same.patch, ...op.patch } as TaskFields & NoteFields & PageFields;
      same.at = op.at;
      return out;
    }
  }
  out.push({ ...op, seq: nextSeq } as StoredOp);
  return out;
}

/** After a create was sent, later ops that pointed at the temporary id point at the real one. */
export function remap(outbox: readonly StoredOp[], tempId: string, realId: string, base: string): StoredOp[] {
  return outbox.map((o) => {
    if ((o.kind === 'task.update' || o.kind === 'note.update' || o.kind === 'page.update') && o.id === tempId) return { ...o, id: realId, base };
    if ((o.kind === 'note.create') && o.input.taskId === tempId) return { ...o, input: { ...o.input, taskId: realId } };
    if ((o.kind === 'note.update') && o.patch.taskId === tempId) return { ...o, patch: { ...o.patch, taskId: realId } };
    return o;
  });
}

// ------------------------------------------------------------------ what the pages show while ops wait
export interface TaskLike { id: string; status: string; completedAt: string | null; updatedAt: string }
export interface NoteLike { id: string; body: string; taskId: string | null; createdAt: string; updatedAt: string }

const TASK_DEFAULTS = { courseId: null, examId: null, seriesId: null, occurrenceOn: null, detached: false, title: '', description: '', dueAt: null, allDay: false, timeZone: 'Asia/Hebron', priority: 'medium', status: 'todo', completedAt: null, archivedAt: null };

const withStatus = <T extends TaskLike>(t: T, patch: TaskFields, at: string): T => {
  const next = { ...t, ...patch } as T;
  if (patch.status !== undefined) next.completedAt = patch.status === 'done' ? (t.completedAt ?? at) : null;
  return next;
};

/** The tasks as the student left them: waiting creates added, waiting edits applied. Ops with a problem are not applied. */
export function overlayTasks<T extends TaskLike>(tasks: readonly T[], outbox: readonly StoredOp[]): T[] {
  let out = tasks.map((t) => ({ ...t }));
  for (const o of outbox) {
    if (o.problem) continue;
    if (o.kind === 'task.create' && !out.some((t) => t.id === o.tempId)) out.push(withStatus({ ...TASK_DEFAULTS, id: o.tempId, updatedAt: o.at } as unknown as T, o.input, o.at));
    if (o.kind === 'task.update') out = out.map((t) => (t.id === o.id ? withStatus(t, o.patch, o.at) : t));
  }
  return out;
}

export function overlayNotes<N extends NoteLike>(notes: readonly N[], outbox: readonly StoredOp[]): N[] {
  let out = notes.map((n) => ({ ...n }));
  for (const o of outbox) {
    if (o.problem) continue;
    if (o.kind === 'note.create' && !out.some((n) => n.id === o.tempId)) out.unshift({ id: o.tempId, body: o.input.body ?? '', taskId: o.input.taskId ?? null, createdAt: o.at, updatedAt: o.at } as N);
    if (o.kind === 'note.update') out = out.map((n) => (n.id === o.id ? { ...n, ...o.patch } : n));
  }
  return out;
}

export interface PageLike { id: string; courseId: string | null; lectureId: string | null; title: string; body: string; pinned: boolean; createdAt: string; updatedAt: string }
/** The notebook as the student left it: pages written offline added (first), offline edits applied. */
export function overlayPages<P extends PageLike>(pages: readonly P[], outbox: readonly StoredOp[]): P[] {
  let out = pages.map((p) => ({ ...p }));
  for (const o of outbox) {
    if (o.problem) continue;
    if (o.kind === 'page.create' && !out.some((p) => p.id === o.tempId)) {
      out.unshift({ id: o.tempId, courseId: o.input.courseId ?? null, lectureId: o.input.lectureId ?? null, title: o.input.title ?? '', body: o.input.body ?? '', pinned: o.input.pinned ?? false, createdAt: o.at, updatedAt: o.at } as P);
    }
    if (o.kind === 'page.update') out = out.map((p) => (p.id === o.id ? { ...p, ...o.patch, updatedAt: o.at } : p));
  }
  return out;
}

/** Ids of records that have a change waiting (for the "waiting to sync" mark). */
export const waitingIds = (outbox: readonly StoredOp[]): string[] => outbox.filter((o) => !o.problem).map((o) => ('tempId' in o ? o.tempId : o.id));

// ------------------------------------------------------------------ the four states (§30)
export type OfflineView =
  | { state: 'off' } // offline work is not turned on for this device
  | { state: 'offline'; savedAt: number | null; waiting: number; problems: number } // showing the device copy
  | { state: 'waiting'; waiting: number; problems: number } // connected, changes not sent yet
  | { state: 'problems'; problems: number } // connected, something needs the student's decision
  | { state: 'synced'; at: number } // everything sent
  | { state: 'idle' }; // on, connected, nothing to say

export function viewOf(v: { enabled: boolean; online: boolean; fromDevice: boolean; savedAt: number | null; outbox: readonly StoredOp[]; syncedAt: number | null; now: number }): OfflineView {
  if (!v.enabled) return { state: 'off' };
  const problems = v.outbox.filter((o) => o.problem).length;
  const waiting = v.outbox.length - problems;
  if (!v.online || v.fromDevice) return { state: 'offline', savedAt: v.savedAt, waiting, problems };
  if (waiting > 0) return { state: 'waiting', waiting, problems };
  if (problems > 0) return { state: 'problems', problems };
  if (v.syncedAt !== null && v.now - v.syncedAt < 8000) return { state: 'synced', at: v.syncedAt };
  return { state: 'idle' };
}

// ------------------------------------------------------------------ files kept on the device (Q-96 a)
export const offlineKind = (mime: string): 'pdf' | 'image' | null =>
  (mime === 'application/pdf' ? 'pdf' : /^image\/(png|jpeg|webp|gif)$/.test(mime) ? 'image' : null);
export type KeepRefusal = 'kind' | 'limit';
/** May this file be kept on the device? `used` = bytes already kept. */
export function canKeep(file: { mime: string; size: number }, used: number): KeepRefusal | null {
  if (!offlineKind(file.mime)) return 'kind';
  if (used + file.size > FILES_LIMIT) return 'limit';
  return null;
}
