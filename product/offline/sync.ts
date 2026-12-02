import { AcademicError, sendNoteCreate, sendNoteUpdate, sendPageCreate, sendPageUpdate, sendTaskCreate, sendTaskUpdate, toAcademicError, type SendResult } from '../student/courses/api';
import { markSynced, nudgeLater, offlineState, reachedServer, replaceOutbox, setSyncing } from './offline';
import { isTemp, remap, type StoredOp } from './rules';

/**
 * Phase 11B — sending what waited (Q-97 a). One op at a time, in the order the student made them:
 *  * sent                        → removed from the outbox;
 *  * the record changed elsewhere → kept as a CONFLICT with the server's version; nothing is
 *                                   overwritten — the student chooses (resolve() below);
 *  * the record no longer exists  → kept as GONE, for the student to dismiss (their text is still shown);
 *  * the server refused it        → kept as REFUSED (for example the subscription ended meanwhile);
 *  * no connection                → stop; everything stays for the next try.
 * Nothing is ever dropped without the student seeing it.
 */
let running: Promise<number> | null = null;

/** Sends the waiting ops. Resolves to how many were sent. Safe to call at any time. */
export function syncNow(): Promise<number> {
  if (running) return running;
  running = run().finally(() => { running = null; });
  return running;
}

async function run(): Promise<number> {
  const s = offlineState();
  if (!s.enabled || !s.outbox.some((o) => !o.problem)) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  setSyncing(true);
  let sent = 0;
  try {
    let box: StoredOp[] = s.outbox.map((o) => ({ ...o }));
    for (let i = 0; i < box.length; i += 1) {
      const op = box[i];
      if (op.problem) continue;
      // an edit of a record whose own create is still stuck cannot be sent yet
      if ((op.kind === 'task.update' || op.kind === 'note.update' || op.kind === 'page.update') && isTemp(op.id)) continue;
      let after: StoredOp | null = op;
      try {
        if (op.kind === 'task.create') {
          const made = await sendTaskCreate(op.input);
          box = remap(box, op.tempId, made.id, made.updatedAt);
          after = null;
        } else if (op.kind === 'note.create') {
          const made = await sendNoteCreate(op.input);
          box = remap(box, op.tempId, made.id, made.updatedAt);
          after = null;
        } else if (op.kind === 'page.create') {
          const made = await sendPageCreate(op.input);
          box = remap(box, op.tempId, made.id, made.updatedAt);
          after = null;
        } else {
          const res: SendResult<{ id: string }> = await sendUpdate(op, op.base || '0001-01-01T00:00:00Z');
          if ('done' in res) after = null;
          else if ('conflict' in res) after = { ...op, problem: 'conflict', server: res.conflict as unknown as Record<string, unknown> };
          else after = { ...op, problem: 'gone', server: null };
        }
      } catch (e) {
        const code = toAcademicError(e).code;
        if (code === 'network') break; // still no connection: try again later
        after = { ...op, problem: 'refused', server: { code } };
      }
      if (after === null) { box = box.filter((o) => o.seq !== op.seq); i -= 1; sent += 1; } else box = box.map((o) => (o.seq === op.seq ? after as StoredOp : o));
      await replaceOutbox(box); // after every op: a closed tab never re-sends what was already sent
    }
    if (sent > 0) { await reachedServer(); markSynced(); nudgeLater(9000); }
    return sent;
  } finally {
    setSyncing(false);
  }
}

/**
 * The student's decision about an op that could not be applied (Q-97 a):
 *  'mine'   — apply my change over the server's current version (now that I have seen it);
 *  'theirs' — keep what is on the server and discard my change.
 * For a record that is gone or a refused change only 'theirs' (dismiss) is possible.
 */
export async function resolve(seq: number, choice: 'mine' | 'theirs'): Promise<void> {
  const box = offlineState().outbox.map((o) => ({ ...o }));
  const op = box.find((o) => o.seq === seq);
  if (!op || !op.problem) return;
  if (choice === 'mine') {
    if (op.problem !== 'conflict' || (op.kind !== 'task.update' && op.kind !== 'note.update' && op.kind !== 'page.update')) throw new AcademicError('invalid');
    const version = String((op.server as { updatedAt?: string } | null)?.updatedAt ?? '');
    const res: SendResult<{ id: string }> = await sendUpdate(op, version);
    if ('conflict' in res) { // it changed again while the student was deciding: show the newer version
      await replaceOutbox(box.map((o) => (o.seq === seq ? { ...o, server: res.conflict as unknown as Record<string, unknown> } : o)));
      throw new AcademicError('stale');
    }
    if ('gone' in res) { await replaceOutbox(box.map((o) => (o.seq === seq ? { ...o, problem: 'gone' as const, server: null } : o))); throw new AcademicError('notFound'); }
  }
  await replaceOutbox(box.filter((o) => o.seq !== seq));
  markSynced(); nudgeLater(9000);
}

/** One waiting edit sent over the version the student saw (task, quick note or notebook page). */
function sendUpdate(op: Extract<StoredOp, { kind: 'task.update' | 'note.update' | 'page.update' }>, base: string): Promise<SendResult<{ id: string }>> {
  if (op.kind === 'task.update') return sendTaskUpdate(op.id, op.patch, base);
  if (op.kind === 'note.update') return sendNoteUpdate(op.id, op.patch, base);
  return sendPageUpdate(op.id, op.patch, base);
}
