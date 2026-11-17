import { createContext, useContext } from 'react';

/**
 * Phase 2: true inside the real product (Next.js + Supabase), false in the Phase 1 preview.
 * Shared screens use it only to drop preview-only parts (simulation badges, sample cards,
 * simulated buttons). The default is false, so the approved preview renders exactly as before.
 */
export const ProductModeContext = createContext(false);
export const useProductMode = (): boolean => useContext(ProductModeContext);

/**
 * 2026-11-17 (owner): the product's "test site" banner shows only where the site is a test copy —
 * a Netlify branch or preview address ("staging--site.netlify.app", "deploy-preview-3--site…") or
 * this computer (development, the browser tests) — and never on the production address.
 */
export const isTestSite = (hostname: string): boolean =>
  hostname.includes('--') || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
