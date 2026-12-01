import { useSyncExternalStore } from 'react';
import * as store from './store';
import { canKeep, enqueue, expired, isTemp, TEMP_PREFIX, viewOf, waitingIds, type KeepRefusal, type NewOp, type OfflineView, type StoredOp } from './rules';

/**
 * Phase 11B — working offline, the state every part of the product reads.
 *
 * Nothing is kept on a device until the student turns the option on there (settings). From then on:
 *  * each successful load leaves a copy on the device; with no connection the pages show that copy;
 *  * a task or a quick note written with no connection waits in the outbox and is sent later
 *    (product/offline/sync.ts) — never over something newer (Q-97 a);
 *  * the copy is deleted on sign-out, when another account signs in, when the option is turned off,
 *    and after 14 days without reaching the server.
 */
export interface KeptAccount { account: unknown; reason: string | null }
interface State {
  ready: boolean; enabled: boolean; owner: string | null; outbox: StoredOp[]; fromDevice: boolean; savedAt: number | null;
  syncedAt: number | null; syncing: boolean; files: { id: string; size: number }[]; wipedForAge: boolean;
}
let state: State = { ready: false, enabled: false, owner: null, outbox: [], fromDevice: false, savedAt: null, syncedAt: null, syncing: false, files: [], wipedForAge: false };
const listeners = new Set<() => void>();
const put = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const offlineState = (): Readonly<State> => state;
export const offlineOn = (): boolean => state.enabled;
export const outbox = (): readonly StoredOp[] => state.outbox;

let starting: Promise<boolean> | null = null;
/** Reads what this device keeps (once). Resolves to whether offline work is on here. */
export function initOffline(now = Date.now()): Promise<boolean> {
  if (starting) return starting;
  starting = (async () => {
    try {
      if (!(await store.exists())) { put({ ready: true }); return false; }
      const [owner, lastOnline] = await Promise.all([store.get<string>('owner'), store.get<number>('lastOnlineAt')]);
      if (!owner || typeof lastOnline !== 'number' || expired(lastOnline, now)) {
        await store.wipe();
        put({ ready: true, wipedForAge: Boolean(owner) });
        return false;
      }
      const [ops, files, kept] = await Promise.all([store.outboxAll<StoredOp>(), store.fileList(), store.get<{ savedAt: number }>('academic')]);
      put({ ready: true, enabled: true, owner, outbox: ops.sort((a, b) => a.seq - b.seq), files: files.map((f) => ({ id: f.id, size: f.size })), savedAt: kept?.savedAt ?? null });
      return true;
    } catch {
      put({ ready: true });
      return false;
    }
  })();
  return starting;
}

/** Turns offline work on for THIS device and this account (the student's own choice, in the settings). */
export async function enableOffline(userId: string, now = Date.now()): Promise<boolean> {
  try {
    await store.wipe();
    await store.set('owner', userId);
    await store.set('enabledAt', now);
    await store.set('lastOnlineAt', now);
    put({ enabled: true, owner: userId, outbox: [], files: [], savedAt: null, fromDevice: false, wipedForAge: false });
    return true;
  } catch { return false; }
}

/** Deletes everything kept on this device and turns offline work off. */
export async function wipeOffline(): Promise<void> {
  await store.wipe().catch(() => {});
  put({ enabled: false, owner: null, outbox: [], files: [], savedAt: null, fromDevice: false, syncedAt: null });
}

/** A signed-in account that is not the one whose copy is kept: the copy goes. */
export async function offlineAccountIs(userId: string): Promise<void> {
  await initOffline();
  if (state.enabled && state.owner !== userId) await wipeOffline();
}

// ------------------------------------------------------------------ copies
const safe = async <T>(run: () => Promise<T>, otherwise: T): Promise<T> => { try { return await run(); } catch { return otherwise; } };

/** The server answered: remember when (the 14 days count from here) and that the pages show live data. */
export async function reachedServer(now = Date.now()): Promise<void> {
  if (!state.enabled) return;
  await safe(() => store.set('lastOnlineAt', now), undefined);
  if (state.fromDevice) put({ fromDevice: false });
}
export async function keep(key: 'academic' | 'notes' | 'notebook', data: unknown, now = Date.now()): Promise<void> {
  if (!state.enabled) return;
  await safe(() => store.set(key, { data, savedAt: now }), undefined);
  if (key === 'academic') put({ savedAt: now });
}
/** The kept copy; reading it means the pages now show the device copy. */
export async function kept<T>(key: 'academic' | 'notes' | 'notebook'): Promise<{ data: T; savedAt: number } | null> {
  if (!state.enabled) return null;
  const v = await safe(() => store.get<{ data: T; savedAt: number }>(key), undefined);
  if (!v) return null;
  put({ fromDevice: true, savedAt: key === 'academic' ? v.savedAt : state.savedAt });
  return v;
}
export async function keepAccount(userId: string, a: KeptAccount): Promise<void> {
  if (!state.enabled || state.owner !== userId) return;
  await safe(() => store.set('account', a), undefined);
}
/** The account as last seen, for when the server cannot be reached. */
export async function keptAccount(): Promise<KeptAccount | null> {
  await initOffline();
  if (!state.enabled) return null;
  return (await safe(() => store.get<KeptAccount>('account'), undefined)) ?? null;
}

// ------------------------------------------------------------------ the outbox
export const newTempId = (): string => `${TEMP_PREFIX}${crypto.randomUUID()}`;
export { isTemp };

async function saveOutbox(next: StoredOp[]): Promise<void> {
  await store.outboxReplace(next); // if this fails the change is NOT accepted: the caller shows the error
  put({ outbox: next });
}
/** Adds a change to wait for a connection. Throws if the device could not store it (nothing is lost silently). */
export async function queue(op: NewOp): Promise<void> {
  if (!state.enabled) throw new Error('offline-off');
  const seq = (state.outbox.reduce((m, o) => Math.max(m, o.seq), 0)) + 1;
  await saveOutbox(enqueue(state.outbox, op, seq));
}
export async function replaceOutbox(next: StoredOp[]): Promise<void> { await saveOutbox(next); }
/** Removes a record created offline before it was ever sent. */
export async function dropTemp(tempId: string): Promise<boolean> {
  const next = state.outbox.filter((o) => !('tempId' in o && o.tempId === tempId));
  if (next.length === state.outbox.length) return false;
  await saveOutbox(next);
  return true;
}
export const setSyncing = (syncing: boolean): void => put({ syncing });
export const markSynced = (now = Date.now()): void => put({ syncedAt: now });

// ------------------------------------------------------------------ files kept on the device (Q-96 a)
export const filesUsed = (): number => state.files.reduce((s, f) => s + f.size, 0);
export const fileKept = (id: string): boolean => state.files.some((f) => f.id === id);
export function mayKeepFile(file: { mime: string; size: number }): KeepRefusal | 'off' | null {
  if (!state.enabled) return 'off';
  return canKeep(file, filesUsed());
}
export async function keepFile(f: { id: string; name: string; mime: string; size: number }, blob: Blob, now = Date.now()): Promise<void> {
  if (!state.enabled) throw new Error('offline-off');
  await store.filePut({ ...f, blob, savedAt: now });
  put({ files: [...state.files.filter((x) => x.id !== f.id), { id: f.id, size: f.size }] });
}
export async function keptFile(id: string): Promise<Blob | null> {
  if (!state.enabled || !fileKept(id)) return null;
  return (await safe(() => store.fileGet(id), undefined))?.blob ?? null;
}
export async function dropFile(id: string): Promise<void> {
  await safe(() => store.fileDelete(id), undefined);
  put({ files: state.files.filter((x) => x.id !== id) });
}

// ------------------------------------------------------------------ for the pages
const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine);
if (typeof window !== 'undefined') {
  // a new state object, so every reader re-renders with the new connection state
  window.addEventListener('online', () => put({}));
  window.addEventListener('offline', () => put({}));
}
let snapshot: { key: State; on: boolean; view: OfflineView; waiting: Set<string> } | null = null;
/** The state in words the interface can show (the four states of §30) and the ids that wait. */
export function useOffline(): { view: OfflineView; waiting: ReadonlySet<string>; state: Readonly<State> } {
  useSyncExternalStore(subscribe, () => state, () => state);
  const on = online();
  if (!snapshot || snapshot.key !== state || snapshot.on !== on) {
    snapshot = { key: state, on, waiting: new Set(waitingIds(state.outbox)),
      view: viewOf({ enabled: state.enabled, online: on, fromDevice: state.fromDevice, savedAt: state.savedAt, outbox: state.outbox, syncedAt: state.syncedAt, now: Date.now() }) };
  }
  return { view: snapshot.view, waiting: snapshot.waiting, state };
}
/** Re-renders readers a few seconds later (used after a sync so "synced" disappears). */
export const nudgeLater = (ms: number): void => { if (typeof window !== 'undefined') window.setTimeout(() => put({}), ms); };
