import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AccessDenied, type StudentRepositories } from './repositories';
import { buildMockData, type MockInputs } from './mock/buildMockData';
import { createMockRepositories } from './mock/mockRepositories';
import type { StudentDataset } from './types';

/**
 * D-04 data gate. Repositories exist only while reading is allowed; every call checks
 * again (defence in depth for the preview — the real rule is enforced on the server).
 * When `canRead` is false the children are not rendered at all, so no academic text
 * can reach the DOM.
 */
interface GateValue { repos: StudentRepositories; version: number }
const GateContext = createContext<GateValue | null>(null);

export function DataGate({ canRead, inputs, delayMs, fail, children, fallback = null }: {
  canRead: boolean; inputs: MockInputs; delayMs: number; fail: boolean; children: ReactNode; fallback?: ReactNode;
}) {
  const live = useRef({ canRead, delayMs, fail, data: null as StudentDataset | null });
  live.current.canRead = canRead;
  live.current.delayMs = delayMs;
  live.current.fail = fail;
  const key = `${inputs.reference.toISOString()}|${inputs.timeZone}|${inputs.variant}|${inputs.scheme}|${inputs.lang}`;
  const data = useMemo(() => (canRead ? buildMockData(inputs) : null), [canRead, key]); // eslint-disable-line react-hooks/exhaustive-deps
  live.current.data = data;
  const repos = useMemo(() => (canRead ? createMockRepositories({
    data: () => { if (!live.current.data) throw new AccessDenied(); return live.current.data; },
    canRead: () => live.current.canRead,
    delayMs: () => live.current.delayMs,
    fail: () => live.current.fail,
  }) : null), [canRead]);
  const [version, setVersion] = useState(0);
  useEffect(() => { setVersion((v) => v + 1); }, [key, fail, delayMs]);
  const value = useMemo(() => (repos ? { repos, version } : null), [repos, version]);
  if (!canRead || !value) return <>{fallback}</>;
  return <GateContext.Provider value={value}>{children}</GateContext.Provider>;
}

export function useRepos(): StudentRepositories {
  const ctx = useContext(GateContext);
  if (!ctx) throw new AccessDenied();
  return ctx.repos;
}

export type QueryState<T> =
  | { status: 'loading'; data: undefined; retry: () => void }
  | { status: 'ok'; data: T; retry: () => void }
  | { status: 'error'; data: undefined; retry: () => void; denied: boolean };

/** Loads read-only data and exposes loading / error / data states (empty is decided by the page). */
export function useQuery<T>(load: (r: StudentRepositories) => Promise<T>, deps: unknown[] = []): QueryState<T> {
  const ctx = useContext(GateContext);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: 'loading' | 'ok' | 'error'; data?: T; denied?: boolean }>({ status: 'loading' });
  useEffect(() => {
    if (!ctx) { setState({ status: 'error', denied: true }); return undefined; }
    let alive = true;
    setState({ status: 'loading' });
    load(ctx.repos).then(
      (data) => { if (alive) setState({ status: 'ok', data }); },
      (e: unknown) => { if (alive) setState({ status: 'error', denied: e instanceof AccessDenied }); },
    );
    return () => { alive = false; };
  }, [ctx, attempt, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  const retry = () => setAttempt((a) => a + 1);
  if (state.status === 'ok') return { status: 'ok', data: state.data as T, retry };
  if (state.status === 'error') return { status: 'error', data: undefined, retry, denied: Boolean(state.denied) };
  return { status: 'loading', data: undefined, retry };
}
