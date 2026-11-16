/**
 * Phase 11B — THE device store (Q-94 a, part 2). This is the ONLY file in the product allowed to
 * use IndexedDB (static check P-6). It exists on a device only after the student turned on
 * "work offline" THERE, holds one student's copy, and is deleted whole on sign-out, when another
 * account signs in, when the student turns the option off, or after 14 days without a connection.
 * What it holds is NOT encrypted (a key would have to sit beside it): the protection is the choice,
 * the wipe and the expiry — said plainly where the option is turned on.
 */
export const DB_NAME = 'offline-device';
const KV = 'kv';
const OUTBOX = 'outbox';
const FILES = 'files';

export interface KeptFile { id: string; name: string; mime: string; size: number; savedAt: number; blob: Blob }

const idb = (): IDBFactory | null => (typeof indexedDB === 'undefined' ? null : indexedDB);
const done = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const finished = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });

let db: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (db) return db;
  const f = idb();
  if (!f) return Promise.reject(new Error('no-idb'));
  db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = f.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(KV)) d.createObjectStore(KV);
      if (!d.objectStoreNames.contains(OUTBOX)) d.createObjectStore(OUTBOX, { keyPath: 'seq' });
      if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES, { keyPath: 'id' });
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); db = null; }; resolve(req.result); };
    req.onerror = () => { db = null; reject(req.error); };
    req.onblocked = () => { db = null; reject(new Error('blocked')); };
  });
  return db;
}

/**
 * Is there a device store? Never creates one: a device that did not opt in keeps nothing at all.
 * (Where the browser cannot list databases, a store opened by this check and found new is removed at once.)
 */
export async function exists(): Promise<boolean> {
  const f = idb();
  if (!f) return false;
  if (typeof f.databases === 'function') {
    try { return (await f.databases()).some((d) => d.name === DB_NAME); } catch { /* fall through */ }
  }
  let fresh = false;
  const found = await new Promise<boolean>((resolve) => {
    const req = f.open(DB_NAME);
    req.onupgradeneeded = () => { fresh = true; };
    req.onsuccess = () => { req.result.close(); resolve(!fresh); };
    req.onerror = () => resolve(false);
  });
  if (fresh) await wipe();
  return found;
}

/** Deletes everything this device keeps. Safe to call when nothing is kept. */
export async function wipe(): Promise<void> {
  const f = idb();
  if (!f) return;
  if (db) { try { (await db).close(); } catch { /* already closed */ } db = null; }
  await new Promise<void>((resolve) => {
    const req = f.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve(); req.onerror = () => resolve(); req.onblocked = () => resolve();
  });
}

export async function get<T>(key: string): Promise<T | undefined> {
  const d = await open();
  return done(d.transaction(KV).objectStore(KV).get(key)) as Promise<T | undefined>;
}
export async function set(key: string, value: unknown): Promise<void> {
  const d = await open();
  const tx = d.transaction(KV, 'readwrite');
  tx.objectStore(KV).put(value, key);
  await finished(tx);
}

export async function outboxAll<T>(): Promise<T[]> {
  const d = await open();
  return done(d.transaction(OUTBOX).objectStore(OUTBOX).getAll()) as Promise<T[]>;
}
/** Replaces the whole outbox in one transaction (all or nothing). */
export async function outboxReplace(ops: readonly { seq: number }[]): Promise<void> {
  const d = await open();
  const tx = d.transaction(OUTBOX, 'readwrite');
  const s = tx.objectStore(OUTBOX);
  s.clear();
  for (const o of ops) s.put(o);
  await finished(tx);
}

export async function filePut(f: KeptFile): Promise<void> {
  const d = await open();
  const tx = d.transaction(FILES, 'readwrite');
  tx.objectStore(FILES).put(f);
  await finished(tx);
}
export async function fileGet(id: string): Promise<KeptFile | undefined> {
  const d = await open();
  return done(d.transaction(FILES).objectStore(FILES).get(id)) as Promise<KeptFile | undefined>;
}
export async function fileDelete(id: string): Promise<void> {
  const d = await open();
  const tx = d.transaction(FILES, 'readwrite');
  tx.objectStore(FILES).delete(id);
  await finished(tx);
}
/** Kept files without their content. */
export async function fileList(): Promise<Omit<KeptFile, 'blob'>[]> {
  const d = await open();
  const all = await (done(d.transaction(FILES).objectStore(FILES).getAll()) as Promise<KeptFile[]>);
  return all.map(({ id, name, mime, size, savedAt }) => ({ id, name, mime, size, savedAt }));
}
