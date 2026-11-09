import { useEffect, useState } from 'react';
import { homeSections, routeNames, type HomeSection, type RouteName } from '../config/routes';

/**
 * Preview-only router on the URL hash (#subscribe, #faq…). Replaced by Next.js
 * app-router files in Phase 2; pages themselves don't depend on it.
 */
export interface RouteState { route: RouteName | 'notFound'; section: HomeSection | null; seq: number }

export function parseHash(hash: string): Omit<RouteState, 'seq'> {
  const h = decodeURIComponent(hash.replace(/^#/, ''));
  if (!h || h === 'main') return { route: 'home', section: null };
  if ((routeNames as string[]).includes(h)) return { route: h as RouteName, section: null };
  if ((homeSections as string[]).includes(h)) return { route: 'home', section: h as HomeSection };
  if (h.startsWith('app/')) return { route: 'app', section: null }; // 1D: nested student-app paths; the app reads the rest of the hash itself.
  if (h.startsWith('admin/')) return { route: 'admin', section: null }; // 1E: nested admin paths; the admin dashboard reads the rest itself.
  return { route: 'notFound', section: null };
}

export function useHashRoute(): RouteState {
  const [state, setState] = useState<RouteState>(() => ({ ...parseHash(window.location.hash), seq: 0 }));
  useEffect(() => {
    const onChange = () => setState((s) => ({ ...parseHash(window.location.hash), seq: s.seq + 1 }));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return state;
}
