import { createContext, useContext } from 'react';

/**
 * Phase 2: true inside the real product (Next.js + Supabase), false in the Phase 1 preview.
 * Shared screens use it only to drop preview-only parts (simulation badges, sample cards,
 * simulated buttons). The default is false, so the approved preview renders exactly as before.
 */
export const ProductModeContext = createContext(false);
export const useProductMode = (): boolean => useContext(ProductModeContext);
