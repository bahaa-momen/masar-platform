/**
 * Route names → URLs. In this preview, pages are addressed by a plain hash
 * (#subscribe) because the hosting frame only passes #name. In Next.js
 * (Phase 2) only this mapping changes ('/subscribe'); components keep using names.
 */
export type RouteName = 'home' | 'subscribe' | 'login' | 'register' | 'forgot-password' | 'account' | 'privacy' | 'terms' | 'design-system' | 'app' | 'admin';
export const routeNames: RouteName[] = ['home', 'subscribe', 'login', 'register', 'forgot-password', 'account', 'privacy', 'terms', 'design-system', 'app', 'admin'];

/** Section anchors on the home page. */
export type HomeSection = 'about' | 'benefits' | 'features' | 'tour' | 'how' | 'data-privacy' | 'pricing-info' | 'faq' | 'contact';
/** 'contact' (public website, W-*, 2026-11-17): a section of the product's home page only. */
export const homeSections: HomeSection[] = ['about', 'benefits', 'features', 'tour', 'how', 'data-privacy', 'pricing-info', 'faq', 'contact'];

export function hrefFor(to: RouteName | HomeSection): string {
  return to === 'home' ? '#' : `#${to}`;
}
