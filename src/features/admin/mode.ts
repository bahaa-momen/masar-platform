import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';
import type { AdminSectionId } from './nav';
import type { Staff } from './model';

/**
 * Phase 2: how the dashboard runs. Preview (default): the labelled 1E simulation.
 * Product: `live` hides the preview-only controls, `later` locks sections built in a later
 * phase, and `StaffActions` adds server-side actions to a staff member's page (P2-7 MFA reset).
 */
export interface AdminMode {
  live: boolean;
  later: Partial<Record<AdminSectionId, string>>;
  StaffActions?: ComponentType<{ staff: Staff }>;
}
export const AdminModeContext = createContext<AdminMode>({ live: false, later: {} });
export const useAdminMode = (): AdminMode => useContext(AdminModeContext);
