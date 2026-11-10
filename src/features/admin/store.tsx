import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '../../services/auth';
import type { Session } from '../../services/auth';
import type { SimScenario } from '../../services/auth/mockAuth';
import { useNow } from '../../lib/useNow';
import { AdminError, can, permissionsOf, reduce, type Actor, type AdminAction, type AdminState, type PermKey, type Staff, type Student, type Subscription, type Text } from './model';
import { buildSeed } from './seed';

export const LINKED_STUDENT = 'stu-linked';
export const LINKED_SUB = 'sub-linked';
export const STUDENT_ACTOR = 'student';

export type DispatchResult = { ok: true } | { ok: false; error: AdminError };

interface LinkedExtra { responsible: string | null; adminNotes: Text; createdAt: string }

export interface AdminStore {
  /** State including the 1C session account (when signed in). */
  state: AdminState;
  now: Date;
  actorId: string;
  actor: Actor;
  me: Staff | null;
  setActor: (id: string) => void;
  can: (key: PermKey) => boolean;
  dispatch: (a: AdminAction) => DispatchResult;
  reset: () => void;
  hasLinked: boolean;
}

const Ctx = createContext<AdminStore | null>(null);
/** Phase 2: the live store (product/admin/liveStore.tsx) provides the same interface through this context. */
export const AdminStoreContext = Ctx;

/**
 * Keeps the dashboard state for the lifetime of the page (memory only), so leaving #admin for the student
 * app or the account page and coming back does not reset it. A reload still starts from the sample data.
 */
const memory: { raw: AdminState | null; actorId: string; extra: LinkedExtra | null } = { raw: null, actorId: 'stf-owner', extra: null };
export function useAdmin(): AdminStore {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAdmin outside AdminStoreProvider');
  return v;
}

/** The 1C simulated session, seen from the dashboard. It is never stored in the admin state. */
function linkedOf(session: Session | null, extra: LinkedExtra, now: Date): { student: Student; sub: Subscription } | null {
  if (!session) return null;
  const pending = session.accountStatus === 'pending' || !session.subscriptionExpiresAt;
  return {
    student: {
      id: LINKED_STUDENT, name: session.user.fullName, email: session.user.email, phone: session.user.phone,
      status: session.accountStatus, suspensionReason: session.suspensionReason, createdAt: extra.createdAt,
      createdBy: 'self', responsible: extra.responsible, storageMb: 0, lastActiveAt: now.toISOString(), linked: true,
    },
    sub: {
      id: LINKED_SUB, studentId: LINKED_STUDENT, status: pending ? 'pending' : 'active',
      startsAt: null, expiresAt: pending ? null : session.subscriptionExpiresAt, durationDays: 30,
      managedBy: null, adminNotes: extra.adminNotes, createdAt: extra.createdAt,
    },
  };
}

/** Which 1C scenario an action on the session account maps to (the simulation knows only these states). */
function scenarioFor(a: AdminAction): SimScenario | null {
  switch (a.type) {
    case 'student.suspend': return a.id === LINKED_STUDENT ? 'suspended' : null;
    case 'student.reactivate': return a.id === LINKED_STUDENT ? 'active' : null;
    case 'sub.activate': case 'sub.renew': case 'sub.extend': return a.id === LINKED_SUB ? 'active' : null;
    default: return null;
  }
}

/**
 * Phase 1E session store: the whole dashboard lives in memory and is lost on reload
 * (no storage, no network — static check 7). Every action goes through model.reduce,
 * which checks the same permission keys the database will enforce later.
 */
export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const { session, simulation } = useAuth();
  const now = useNow(30000); // D-04 states use the real clock (A-2).
  const [raw, setRawState] = useState<AdminState>(() => memory.raw ?? (memory.raw = buildSeed(new Date())));
  const [actorId, setActorState] = useState(memory.actorId);
  const extraRef = useRef<LinkedExtra>(memory.extra ?? (memory.extra = { responsible: null, adminNotes: '', createdAt: new Date().toISOString() }));
  const setRaw = useCallback((next: AdminState) => { memory.raw = next; setRawState(next); }, []);
  const setActorId = useCallback((id: string) => { memory.actorId = id; setActorState(id); }, []);
  const [, bump] = useState(0);

  const linked = linkedOf(session, extraRef.current, now);
  const state = useMemo<AdminState>(() => (linked
    ? { ...raw, students: [linked.student, ...raw.students], subscriptions: [linked.sub, ...raw.subscriptions] }
    : raw), [raw, linked?.student.status, linked?.student.name, linked?.student.email, linked?.sub.expiresAt, linked?.sub.status, linked?.student.responsible, linked?.sub.adminNotes, linked?.student.suspensionReason]);

  const me = actorId === STUDENT_ACTOR ? null : state.staff.find((s) => s.id === actorId) ?? null;
  const actor: Actor = me ? { kind: 'staff', staff: me } : { kind: 'student' };

  const dispatch = useCallback((a: AdminAction): DispatchResult => {
    const at = new Date();
    try {
      const next = reduce(state, actor, a, at);
      const l = next.students.find((s) => s.id === LINKED_STUDENT);
      const ls = next.subscriptions.find((s) => s.id === LINKED_SUB);
      if (l || ls) memory.extra = extraRef.current = { ...extraRef.current, responsible: l?.responsible ?? null, adminNotes: ls?.adminNotes ?? '' };
      setRaw({ ...next, students: next.students.filter((s) => !s.linked), subscriptions: next.subscriptions.filter((s) => s.id !== LINKED_SUB) });
      const sc = scenarioFor(a);
      if (sc && simulation) { simulation.setScenario(sc); simulation.applyToSession(); }
      bump((n) => n + 1);
      return { ok: true };
    } catch (e) {
      if (e instanceof AdminError) return { ok: false, error: e };
      throw e;
    }
  }, [state, actor, simulation, setRaw]);

  const value = useMemo<AdminStore>(() => ({
    state, now, actorId, actor, me,
    setActor: setActorId,
    can: (k) => can(actor, k),
    dispatch,
    reset: () => { setRaw(buildSeed(new Date())); memory.extra = extraRef.current = { responsible: null, adminNotes: '', createdAt: new Date().toISOString() }; },
    hasLinked: Boolean(linked),
  }), [state, now, actorId, actor, me, dispatch, linked, setRaw, setActorId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export { permissionsOf };
