import { hrefFor, type RouteName } from '../../config/routes';

/** Programmatic navigation by route name. Becomes router.push() in Next.js (Phase 2). */
export function navigate(to: RouteName): void {
  window.location.hash = hrefFor(to);
}
