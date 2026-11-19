/**
 * Phase 12C (Q-127 a) — the client the student's pages use while the owner views them. It answers every read
 * from the rows of the owner's access window (already read through the database, which logged each table), and
 * REFUSES every write, every file link, every function call and every other request. Nothing here can change
 * anything for the student or for anyone else.
 *
 * A few public, non-personal tables (the verses, announcements, ticket categories, the plans) are read with the
 * owner's own client, for reading only; every other table that is not in the window is empty.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ViewAs, ViewRow } from './state';

export const READ_ONLY = 'read_only';
const refused = { message: READ_ONLY, code: '42501', details: '', hint: '' };
/** Public, non-personal tables the pages may read with the owner's own client. */
export const PUBLIC_TABLES: ReadonlySet<string> = new Set(['section_verses', 'announcements', 'ticket_categories', 'plans']);

type Result = { data: unknown; error: typeof refused | null; count?: number | null };

/** A request that always fails as "read only", whatever is chained after it. */
function refusedBuilder(): unknown {
  const b: unknown = new Proxy(function () {} as object, {
    get(_t, k) {
      if (k === 'then') return (ok: (r: Result) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve<Result>({ data: null, error: refused, count: null }).then(ok, ko);
      if (k === 'catch' || k === 'finally') return (f: () => unknown) => Promise.resolve({ data: null, error: refused }).finally(f);
      return () => b;
    },
    apply() { return b; },
  });
  return b;
}

const DATEISH = /^\d{4}-\d{2}-\d{2}/;
/** Compares two stored values the way the database would for the filters the pages use. */
export function cmp(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // nulls last (the database default for ascending order)
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  const sa = String(a), sb = String(b);
  if (DATEISH.test(sa) && DATEISH.test(sb)) {
    const da = Date.parse(sa.length === 10 ? `${sa}T00:00:00Z` : sa), db = Date.parse(sb.length === 10 ? `${sb}T00:00:00Z` : sb);
    if (!Number.isNaN(da) && !Number.isNaN(db) && sa.length > 10 && sb.length > 10) return da - db;
  }
  if (!Number.isNaN(Number(sa)) && !Number.isNaN(Number(sb)) && sa.trim() !== '' && sb.trim() !== '') return Number(sa) - Number(sb);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
const same = (a: unknown, b: unknown): boolean => (a == null || b == null ? a == null && b == null : String(a) === String(b));

/** A read of one table from the window's rows: filters, order, limits, single rows and counts. */
export function tableQuery(source: ViewRow[]): unknown {
  let rows = source.slice();
  const orders: Array<{ col: string; asc: boolean }> = [];
  let from = 0, to = Infinity, single: 0 | 1 | 2 = 0, head = false, counted = false;
  const run = (): Result => {
    let out = rows.slice();
    if (orders.length) out.sort((x, y) => { for (const o of orders) { const c = cmp(x[o.col], y[o.col]); if (c) return o.asc ? c : -c; } return 0; });
    const total = out.length;
    out = out.slice(from, to === Infinity ? undefined : to + 1);
    if (single) {
      if (out.length === 1) return { data: out[0], error: null };
      if (single === 1 && out.length === 0) return { data: null, error: null };
      return { data: null, error: { ...refused, message: out.length ? 'multiple rows' : 'no rows', code: 'PGRST116' } };
    }
    return { data: head ? null : out, error: null, count: counted ? total : null };
  };
  const b: Record<string, unknown> = {};
  const self = () => b;
  Object.assign(b, {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => { if (opts?.count) counted = true; if (opts?.head) head = true; return b; },
    eq: (c: string, v: unknown) => { rows = rows.filter((r) => same(r[c], v)); return b; },
    neq: (c: string, v: unknown) => { rows = rows.filter((r) => !same(r[c], v)); return b; },
    in: (c: string, vs: unknown[]) => { rows = rows.filter((r) => vs.some((v) => same(r[c], v))); return b; },
    is: (c: string, v: unknown) => { rows = rows.filter((r) => (v === null ? r[c] == null : r[c] === v)); return b; },
    not: (c: string, op: string, v: unknown) => {
      rows = rows.filter((r) => (op === 'is' ? (v === null ? r[c] != null : r[c] !== v) : op === 'eq' ? !same(r[c], v) : true));
      return b;
    },
    gt: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] != null && cmp(r[c], v) > 0); return b; },
    gte: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] != null && cmp(r[c], v) >= 0); return b; },
    lt: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] != null && cmp(r[c], v) < 0); return b; },
    lte: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] != null && cmp(r[c], v) <= 0); return b; },
    order: (col: string, o?: { ascending?: boolean }) => { orders.push({ col, asc: o?.ascending !== false }); return b; },
    limit: (n: number) => { to = Math.min(to, from + n - 1); return b; },
    range: (a: number, z: number) => { from = a; to = z; return b; },
    single: () => { single = 2; return b; },
    maybeSingle: () => { single = 1; return b; },
    abortSignal: self, returns: self, throwOnError: self,
    // any write in the middle of a read chain is refused
    insert: () => refusedBuilder(), update: () => refusedBuilder(), upsert: () => refusedBuilder(), delete: () => refusedBuilder(),
    then: (ok: (r: Result) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, ko),
  });
  return b;
}

/** The read answers of the student's own functions; every other function is refused. */
function rpcAnswer(fn: string, v: ViewAs): Result {
  const now = Date.now();
  switch (fn) {
    case 'my_account':
      return { data: { id: v.studentId, display_name: v.name, email: v.email, whatsapp: null, account_status: 'active', access: 'read_only',
        expires_at: new Date(now - 60000).toISOString(), read_only_until: v.expiresAt, staff_role: null, aal2: false, permissions: [] }, error: null };
    case 'my_plans': return { data: [], error: null };
    case 'my_ai_status': return { data: { enabled: false }, error: null };
    case 'my_invite': return { data: null, error: null };
    case 'my_notice_days': return { data: 3, error: null };
    case 'launch_offer': return { data: { active: false }, error: null };
    case 'file_text_search': return { data: [], error: null };
    // the platform's default quota (the page uses it when the answer is empty)
    case 'my_storage_quota': return { data: null, error: null };
    // the owner's view is never counted as the student's use of a section (nothing is sent)
    case 'usage_ping': return { data: null, error: null };
    default: return { data: null, error: refused };
  }
}

/** The whole client of the view. `real` is the owner's own client, used ONLY to read the public tables. */
export function readonlyClient(v: ViewAs, real: SupabaseClient): SupabaseClient {
  const user = { id: v.studentId, email: v.email, app_metadata: {}, user_metadata: { display_name: v.name }, aud: 'authenticated', created_at: '' };
  const session = { user, access_token: '', refresh_token: '', expires_in: 0, token_type: 'bearer' };
  const noSub = { data: { subscription: { unsubscribe() {} } } };
  const c = {
    from(table: string) {
      if (Object.prototype.hasOwnProperty.call(v.tables, table)) return tableQuery(v.tables[table]);
      if (table === 'profiles') return tableQuery([{ id: v.studentId, display_name: v.name, email: v.email, suspension_reason: null }]);
      if (PUBLIC_TABLES.has(table)) {
        return { select: (...a: unknown[]) => (real.from(table).select as (...x: unknown[]) => unknown)(...a),
          insert: () => refusedBuilder(), update: () => refusedBuilder(), upsert: () => refusedBuilder(), delete: () => refusedBuilder() };
      }
      return tableQuery([]);
    },
    rpc(fn: string) {
      const r = rpcAnswer(fn, v);
      const p = Promise.resolve(r);
      return Object.assign(p, { single: () => p, maybeSingle: () => p, select: () => p, abortSignal: () => p, throwOnError: () => p });
    },
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: () => noSub,
      refreshSession: async () => ({ data: { session }, error: null }),
      signOut: async () => ({ error: null }),
      updateUser: async () => ({ data: null, error: refused }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
        listFactors: async () => ({ data: { all: [], totp: [], phone: [] }, error: null }),
        enroll: async () => ({ data: null, error: refused }), challenge: async () => ({ data: null, error: refused }),
        verify: async () => ({ data: null, error: refused }), unenroll: async () => ({ data: null, error: refused }),
      },
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: null, error: refused }), createSignedUrls: async () => ({ data: null, error: refused }),
        createSignedUploadUrl: async () => ({ data: null, error: refused }), download: async () => ({ data: null, error: refused }),
        upload: async () => ({ data: null, error: refused }), uploadToSignedUrl: async () => ({ data: null, error: refused }),
        remove: async () => ({ data: null, error: refused }), move: async () => ({ data: null, error: refused }),
        list: async () => ({ data: [], error: null }),
      }),
    },
    functions: { invoke: async () => ({ data: null, error: refused }) },
    channel() { const ch = { on: () => ch, subscribe: () => ch, unsubscribe: async () => 'ok', send: async () => 'ok' }; return ch; },
    removeChannel: async () => 'ok',
    removeAllChannels: async () => [],
  };
  return c as unknown as SupabaseClient;
}
